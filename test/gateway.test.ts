import { createHmac } from 'node:crypto';
import { status } from '@grpc/grpc-js';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(
  () => ({}) as Record<string, ReturnType<typeof import('./fakes').fakeGrpcService>>,
);
vi.mock('../src/grpc/auth.client', async () => {
  const { fakeGrpcService } = await import('./fakes');
  fakes.auth = fakeGrpcService();
  return { AuthService: fakes.auth.client };
});
vi.mock('../src/grpc/user.client', async () => {
  const { fakeGrpcService } = await import('./fakes');
  fakes.user = fakeGrpcService();
  return { UserService: fakes.user.client };
});
vi.mock('../src/grpc/ride.client', async () => {
  const { fakeGrpcService } = await import('./fakes');
  fakes.ride = fakeGrpcService();
  return { RideService: fakes.ride.client };
});
vi.mock('../src/grpc/chat.client', async () => {
  const { fakeGrpcService } = await import('./fakes');
  fakes.chat = fakeGrpcService();
  return { ChatService: fakes.chat.client };
});

// Razorpay's API is faked; the signature check stays real.
const razorpay = vi.hoisted(() => ({ orders: { create: vi.fn(), fetch: vi.fn() } }));
vi.mock('../src/services/razorpay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/razorpay')>()),
  getRazorpay: () => razorpay,
}));

import App from '../src/app';
import { requestContext } from '../src/observability/context';
import { grpcError } from './fakes';

const { app } = new App();
const RIDE = '65f000000000000000000001';
const DRIVER = '65f0000000000000000000d1';
const ALICE = '65f0000000000000000000a1';

const sign = (orderId: string, paymentId: string) =>
  createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

/** Tokens are opaque to the gateway: the (faked) Auth Service decides. */
function signedInAs(userId: string, role = 'user') {
  fakes.auth.handlers.IsAuthenticated = ({ token, requiredRole }) => {
    if (token !== `token-of-${userId}`) throw grpcError(status.UNAUTHENTICATED);
    if (requiredRole && requiredRole !== role) throw grpcError(status.PERMISSION_DENIED);
    return { user_id: userId, role };
  };
  return { Authorization: `Bearer token-of-${userId}` };
}

const ride = {
  _id: RIDE,
  riderId: DRIVER,
  status: 'available',
  numSeats: 2,
  pricePerSeat: 350,
  passengers: [{ id: ALICE, name: 'Alice', phoneNumber: 9876543210, image: '' }],
};
const users: Record<string, object> = {
  [ALICE]: { _id: ALICE, name: 'Alice', email: 'a@x.io', phoneNumber: '1', userImage: '' },
  [DRIVER]: { _id: DRIVER, name: 'Dan', email: 'd@x.io', phoneNumber: '2', userImage: '' },
};

beforeEach(() => {
  for (const f of Object.values(fakes)) {
    for (const k of Object.keys(f.handlers)) delete f.handlers[k];
    f.calls.length = 0;
  }
  razorpay.orders.create.mockReset();
  razorpay.orders.fetch.mockReset();
  fakes.ride.handlers.GetRide = () => ride;
  fakes.user.handlers.GetUser = ({ id }) => users[id as string] ?? {};
});

describe('basics', () => {
  it('serves /health and a JSON 404', async () => {
    expect((await request(app).get('/health')).body.status).toBe('ok');
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Not found' });
  });

  it('answers malformed JSON with a 400 JSON error', async () => {
    const res = await request(app)
      .post('/api/user/loginUser')
      .set('content-type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Malformed JSON body' });
  });
});

describe('request ids', () => {
  it('reuses a valid X-Request-Id and keeps it, with the user, for downstream calls', async () => {
    // The gRPC interceptor reads this same context to set x-request-id metadata.
    let seen: unknown;
    fakes.ride.handlers.GetRide = () => ((seen = requestContext.getStore()), ride);
    const res = await request(app)
      .get(`/api/ride/getRide/${RIDE}`)
      .set(signedInAs(ALICE))
      .set('X-Request-Id', 'trace-1');
    expect(res.headers['x-request-id']).toBe('trace-1');
    expect(seen).toEqual({ requestId: 'trace-1', userId: ALICE });
  });

  it('replaces an unsafe X-Request-Id', async () => {
    const res = await request(app).get('/health').set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('authenticate / requireSelf', () => {
  it('401 without a token, 401 for a bad token, 403 for the wrong role', async () => {
    signedInAs(ALICE);
    expect((await request(app).get(`/api/ride/getRide/${RIDE}`)).status).toBe(401);
    expect(
      (await request(app).get(`/api/ride/getRide/${RIDE}`).set('Authorization', 'Bearer forged'))
        .status,
    ).toBe(401);
    expect((await request(app).get('/api/admin/getUsers').set(signedInAs(ALICE))).status).toBe(403);
  });

  it('503 when the Auth Service is down, without leaking details', async () => {
    fakes.auth.handlers.IsAuthenticated = () => {
      throw grpcError(status.UNAVAILABLE, 'connect ECONNREFUSED 10.0.0.5:50002');
    };
    const res = await request(app)
      .get(`/api/ride/getRide/${RIDE}`)
      .set('Authorization', 'Bearer x');
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });

  it('never sends raw gRPC errors to the browser', async () => {
    fakes.user.handlers.LoginUser = () => {
      throw Object.assign(new Error('14 UNAVAILABLE: connect ECONNREFUSED 10.0.0.7:50001'), {
        code: status.UNAVAILABLE,
        details: 'connect ECONNREFUSED 10.0.0.7:50001',
        metadata: { internal: true },
      });
    };
    const res = await request(app)
      .post('/api/user/loginUser')
      .send({ email: 'a@x.io', password: 'x' });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ message: 'Service temporarily unavailable' });
  });

  it("passes a service's validation message through as a 400", async () => {
    fakes.user.handlers.SignupOtp = () => {
      throw grpcError(status.INVALID_ARGUMENT, 'A valid email is required');
    };
    const res = await request(app).post('/api/user/signupOtp').send({ email: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'A valid email is required' });
  });

  it('admin verification cannot be redirected to another user via the body', async () => {
    fakes.user.handlers.userVerification = () => ({ message: 'success' });
    await request(app)
      .post(`/api/admin/user/${ALICE}/verification`)
      .set(signedInAs('admin-1', 'admin'))
      .send({ id: DRIVER, action: 'approve' });
    expect(fakes.user.calls.find((c) => c.rpc === 'userVerification')?.request.id).toBe(ALICE);
  });

  it("refuses to act on another user's account", async () => {
    const res = await request(app)
      .post(`/api/user/changePassword/${DRIVER}`)
      .set(signedInAs(ALICE))
      .send({ currentPassword: 'x', newPassword: 'y' });
    expect(res.status).toBe(403);
    expect(fakes.user.calls.map((c) => c.rpc)).not.toContain('ChangePassword');
  });
});

describe('rides', () => {
  it('publishes as the signed-in user, ignoring a riderId in the body', async () => {
    fakes.ride.handlers.PublishRide = () => ({ message: 'RideCreated', rideId: RIDE });
    await request(app)
      .post('/api/ride/publishRide')
      .set(signedInAs(ALICE))
      .send({ rideData: { riderId: DRIVER, start_lat: 1, start_lng: 1, end_lat: 2, end_lng: 2 } });
    const call = fakes.ride.calls.find((c) => c.rpc === 'PublishRide');
    expect(call?.request.riderId).toBe(ALICE);
  });

  it("hides passengers' phone numbers from everyone but the driver", async () => {
    const asPassenger = await request(app).get(`/api/ride/getRide/${RIDE}`).set(signedInAs(ALICE));
    expect(asPassenger.body.passengers?.[0]?.phoneNumber).toBeUndefined();
    const asDriver = await request(app).get(`/api/ride/getRide/${RIDE}`).set(signedInAs(DRIVER));
    expect(asDriver.body.passengers?.[0]?.phoneNumber).toBe(9876543210);
  });

  it('lists ride history for the caller and names the driver only on booked rides', async () => {
    fakes.ride.handlers.GetUserRides = () => ({
      rides: [
        { _id: 'r1', role: 'driver', riderId: ALICE },
        { _id: 'r2', role: 'passenger', riderId: DRIVER },
      ],
    });
    fakes.user.handlers.GetUsersByRides = () => ({
      users: [{ _id: DRIVER, name: 'Dee', userImage: '', isVerified: 'true', email: 'd@x.dev' }],
    });
    const res = await request(app).get('/api/ride/my-rides').set(signedInAs(ALICE));
    expect(res.status).toBe(200);
    expect(fakes.ride.calls.find((c) => c.rpc === 'GetUserRides')?.request.userId).toBe(ALICE);
    expect(res.body[0].driver).toBeUndefined();
    expect(res.body[1].driver).toEqual({
      _id: DRIVER,
      name: 'Dee',
      userImage: '',
      isVerified: 'true',
    });
  });

  it('edits as the caller, forwards only editable fields, and maps reasons to statuses', async () => {
    fakes.ride.handlers.UpdateRide = () => ({ message: 'success', seatsBooked: 1 });
    const ok = await request(app).put(`/api/ride/updateRide/${RIDE}`).set(signedInAs(DRIVER)).send({
      rideDate: '2030-05-10',
      rideTime: '07:00 AM',
      numSeats: 3,
      pricePerSeat: 300,
      car: 'Swift',
      riderId: ALICE,
      status: 'cancelled',
    });
    expect(ok.status).toBe(200);
    const sent = fakes.ride.calls.find((c) => c.rpc === 'UpdateRide')?.request;
    expect(sent).toMatchObject({
      id: RIDE,
      requesterId: DRIVER,
      rideTime: '07:00 AM',
      numSeats: 3,
    });
    expect(sent).not.toHaveProperty('riderId');
    expect(sent).not.toHaveProperty('status');

    const statusFor = async (reply: Record<string, string>) => {
      fakes.ride.handlers.UpdateRide = () => reply;
      return (
        await request(app).put(`/api/ride/updateRide/${RIDE}`).set(signedInAs(ALICE)).send({})
      ).status;
    };
    expect(await statusFor({ message: 'Forbidden' })).toBe(403);
    expect(await statusFor({ message: 'Ride not found' })).toBe(404);
    expect(await statusFor({ message: 'Someone booked a seat', reason: 'conflict' })).toBe(409);
    expect(await statusFor({ message: 'Pick a valid day', reason: 'invalid' })).toBe(400);
  });

  it('cancels a booking for the caller only and maps the answer to a status', async () => {
    fakes.ride.handlers.CancelBooking = () => ({
      message: 'success',
      refundable: true,
      refundAmount: 79000,
    });
    const ok = await request(app)
      .post(`/api/ride/cancelBooking/${RIDE}`)
      .set(signedInAs(ALICE))
      .send({ passengerId: DRIVER });
    expect(ok.status).toBe(200);
    expect(fakes.ride.calls.find((c) => c.rpc === 'CancelBooking')?.request).toEqual({
      id: RIDE,
      passengerId: ALICE,
      riderName: 'Dan',
      riderEmail: 'd@x.io',
    });

    // The driver lookup is best-effort: the cancellation goes ahead without it.
    fakes.user.handlers.GetUser = () => {
      throw new Error('user service down');
    };
    fakes.ride.calls.length = 0;
    const blind = await request(app).post(`/api/ride/cancelBooking/${RIDE}`).set(signedInAs(ALICE));
    expect(blind.status).toBe(200);
    expect(fakes.ride.calls.find((c) => c.rpc === 'CancelBooking')?.request).toMatchObject({
      riderEmail: '',
    });

    const statusFor = async (reply: Record<string, string>) => {
      fakes.ride.handlers.CancelBooking = () => reply;
      return (await request(app).post(`/api/ride/cancelBooking/${RIDE}`).set(signedInAs(ALICE)))
        .status;
    };
    expect(await statusFor({ message: 'Booking not found' })).toBe(404);
    expect(await statusFor({ message: 'This ride has already left', reason: 'conflict' })).toBe(
      409,
    );
  });

  it('passes refund counts back when a ride is cancelled', async () => {
    fakes.ride.handlers.CancelRide = () => ({ message: 'success', refunded: 2, refundsPending: 1 });
    const res = await request(app).put(`/api/ride/cancelRide/${RIDE}`).set(signedInAs(DRIVER));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'success', refunded: 2, refundsPending: 1 });
  });

  it('cancels with the caller as requester and maps Forbidden to 403', async () => {
    fakes.ride.handlers.CancelRide = () => ({ message: 'Forbidden' });
    const res = await request(app).put(`/api/ride/cancelRide/${RIDE}`).set(signedInAs(ALICE));
    expect(res.status).toBe(403);
    expect(fakes.ride.calls.find((c) => c.rpc === 'CancelRide')?.request.requesterId).toBe(ALICE);
  });
});

describe('payments', () => {
  it('creates the order server-side from the ride price, bound to ride and passenger', async () => {
    razorpay.orders.create.mockResolvedValue({ id: 'order_1', amount: 35000, currency: 'INR' });
    const res = await request(app)
      .post(`/api/ride/payment/${RIDE}`)
      .set(signedInAs(ALICE))
      .send({ amount: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'order_1',
      amount: 35000,
      currency: 'INR',
      key: 'rzp_test_key',
    });
    expect(razorpay.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 35000, notes: { rideId: RIDE, passengerId: ALICE } }),
    );
  });

  it("won't create an order for the driver's own ride or a full ride", async () => {
    expect(
      (await request(app).post(`/api/ride/payment/${RIDE}`).set(signedInAs(DRIVER))).status,
    ).toBe(400);
    fakes.ride.handlers.GetRide = () => ({ ...ride, numSeats: 0 });
    expect(
      (await request(app).post(`/api/ride/payment/${RIDE}`).set(signedInAs(ALICE))).status,
    ).toBe(409);
    expect(razorpay.orders.create).not.toHaveBeenCalled();
  });

  it('rejects a forged signature without contacting Razorpay or booking', async () => {
    const res = await request(app)
      .post(`/api/ride/paymentSuccess/${RIDE}`)
      .set(signedInAs(ALICE))
      .send({ orderId: 'order_1', paymentId: 'pay_1', signature: 'f'.repeat(64) });
    expect(res.status).toBe(400);
    expect(razorpay.orders.fetch).not.toHaveBeenCalled();
    expect(fakes.ride.calls.map((c) => c.rpc)).not.toContain('PaymentSuccess');
  });

  it('rejects a genuine payment made for another ride or passenger', async () => {
    razorpay.orders.fetch.mockResolvedValue({
      id: 'order_1',
      amount: 35000,
      notes: { rideId: RIDE, passengerId: DRIVER },
    });
    const res = await request(app)
      .post(`/api/ride/paymentSuccess/${RIDE}`)
      .set(signedInAs(ALICE))
      .send({ orderId: 'order_1', paymentId: 'pay_1', signature: sign('order_1', 'pay_1') });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Payment does not match this booking');
    expect(fakes.ride.calls.map((c) => c.rpc)).not.toContain('PaymentSuccess');
  });

  it('books with the amount from Razorpay and people from our records', async () => {
    razorpay.orders.fetch.mockResolvedValue({
      id: 'order_1',
      amount: 35000,
      notes: { rideId: RIDE, passengerId: ALICE },
    });
    fakes.ride.handlers.PaymentSuccess = () => ({ message: 'success' });
    const res = await request(app)
      .post(`/api/ride/paymentSuccess/${RIDE}`)
      .set(signedInAs(ALICE))
      .send({
        orderId: 'order_1',
        paymentId: 'pay_1',
        signature: sign('order_1', 'pay_1'),
        amount: 1,
      });
    expect(res.status).toBe(200);
    const booking = fakes.ride.calls.find((c) => c.rpc === 'PaymentSuccess')!.request;
    expect(booking).toMatchObject({
      id: RIDE,
      amount: 35000,
      paymentId: 'pay_1',
      passengerId: ALICE,
      riderId: DRIVER,
    });
  });
});
