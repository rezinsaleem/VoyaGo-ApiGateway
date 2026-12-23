import { Request, Response } from 'express';
import { StatusCode } from '../../interfaces/enum';
import { SearchRidesResponse } from '../../interfaces/interface';
import { UserService } from '../../grpc/user.client';
import { RideService } from '../../grpc/ride.client';
import { grpcCall, sendGrpcError } from '../../grpc/call';
import { getRazorpay, isValidPaymentSignature, razorpayKeyId } from '../../services/razorpay';

interface Passenger {
  id: string;
  name: string;
  phoneNumber?: string;
  image?: string;
}

interface RideDetails {
  _id: string;
  riderId: string;
  status: string;
  numSeats: number;
  pricePerSeat: number;
  passengers: Passenger[];
  [key: string]: unknown;
}

interface UserRide {
  _id: string;
  role: 'driver' | 'passenger';
  riderId: string;
  [key: string]: unknown;
}

interface UserRecord {
  message: string;
  _id: string;
  name: string;
  email: string;
  phoneNumber: string;
  userImage: string;
  isVerified: string;
  [key: string]: unknown;
}

/** Fields of a driver shown to logged-in passengers; never ID documents or account status. */
const publicRiderProfile = (u?: UserRecord) =>
  u && {
    _id: u._id,
    name: u.name,
    userImage: u.userImage,
    isVerified: u.isVerified,
    email: u.email,
    phoneNumber: u.phoneNumber,
  };

/** Other passengers' phone numbers are only for the driver. */
const withoutPhones = (passengers: Passenger[] = []) =>
  passengers.map(({ id, name, image }) => ({ id, name, image }));

async function findRide(id: string): Promise<RideDetails | undefined> {
  const ride = await grpcCall<RideDetails>(RideService, 'GetRide', { id });
  // The Ride Service answers "not found" with an empty message rather than an error.
  return ride?._id ? ride : undefined;
}

async function findUser(id: string): Promise<UserRecord | undefined> {
  const user = await grpcCall<UserRecord>(UserService, 'GetUser', { id });
  return user?._id ? user : undefined;
}

export default class rideController {
  publishRide = async (req: Request, res: Response) => {
    try {
      const rideData = {
        ...(req.body?.rideData ?? {}),
        // The driver is whoever is signed in, never an id taken from the request body.
        riderId: req.user!.userId,
        status: 'available',
      };
      const result = await grpcCall<{ message: string }>(RideService, 'PublishRide', rideData);
      res.status(StatusCode.Created).json(result);
    } catch (err) {
      sendGrpcError(res, err, 'PublishRide failed');
    }
  };

  getRide = async (req: Request, res: Response) => {
    try {
      const ride = await findRide(req.params.id);
      if (!ride) return res.status(StatusCode.NotFound).json({ message: 'RideNotFound' });
      const isDriver = ride.riderId === req.user!.userId;
      res.status(StatusCode.OK).json({
        ...ride,
        passengers: isDriver ? ride.passengers : withoutPhones(ride.passengers),
      });
    } catch (err) {
      sendGrpcError(res, err, 'GetRide failed');
    }
  };

  searchRides = async (req: Request, res: Response) => {
    try {
      const result = await grpcCall<SearchRidesResponse>(RideService, 'SearchRides', req.body);
      // A driver searching shouldn't be offered their own rides.
      const rides = (result?.rides ?? []).filter((ride) => ride.riderId !== req.user!.userId);
      if (rides.length === 0) return res.status(StatusCode.OK).json([]);

      const riderIds = [...new Set(rides.map((ride) => ride.riderId))];
      const { users = [] } = await grpcCall<{ users: UserRecord[] }>(
        UserService,
        'GetUsersByRides',
        { riderIds },
      );
      const ridersById = new Map(users.map((u) => [u._id, u]));

      res.status(StatusCode.OK).json(
        rides.map((ride) => ({
          ...ride,
          passengers: withoutPhones(ride.passengers as unknown as Passenger[]),
          riderDetails: publicRiderProfile(ridersById.get(ride.riderId)),
        })),
      );
    } catch (err) {
      sendGrpcError(res, err, 'SearchRides failed');
    }
  };

  /** The signed-in user's rides, driving and booked, newest first. Booked rides name the driver. */
  myRides = async (req: Request, res: Response) => {
    try {
      const { rides = [] } = await grpcCall<{ rides?: UserRide[] }>(RideService, 'GetUserRides', {
        userId: req.user!.userId,
      });
      const riderIds = [
        ...new Set(rides.filter((r) => r.role === 'passenger').map((r) => r.riderId)),
      ];
      const { users = [] } = riderIds.length
        ? await grpcCall<{ users?: UserRecord[] }>(UserService, 'GetUsersByRides', { riderIds })
        : {};
      const drivers = new Map(users.map((u) => [u._id, u]));
      res.status(StatusCode.OK).json(
        rides.map((ride) => {
          const d = ride.role === 'passenger' ? drivers.get(ride.riderId) : undefined;
          return d
            ? {
                ...ride,
                driver: {
                  _id: d._id,
                  name: d.name,
                  userImage: d.userImage,
                  isVerified: d.isVerified,
                },
              }
            : ride;
        }),
      );
    } catch (err) {
      sendGrpcError(res, err, 'GetUserRides failed');
    }
  };

  /**
   * Step 1 of booking: create a Razorpay order. The amount comes from the ride's
   * price on the server, never from the client.
   */
  payment = async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const passengerId = req.user!.userId;

      const ride = await findRide(id);
      if (!ride) return res.status(StatusCode.NotFound).json({ message: 'RideNotFound' });
      if (ride.status !== 'available') {
        return res.status(StatusCode.Conflict).json({ message: 'Ride is no longer available' });
      }
      if (ride.numSeats < 1)
        return res.status(StatusCode.Conflict).json({ message: 'Ride is full' });
      if (ride.riderId === passengerId) {
        return res.status(StatusCode.BadRequest).json({ message: "You can't book your own ride" });
      }

      const order = await getRazorpay().orders.create({
        amount: Math.round(Number(ride.pricePerSeat) * 100), // paise
        currency: 'INR',
        receipt: `r_${id}_${Date.now().toString(36)}`, // Razorpay limit: 40 chars
        // Bound to this ride and passenger; checked again in paymentSuccess.
        notes: { rideId: id, passengerId },
      });

      res.status(StatusCode.OK).json({
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        key: razorpayKeyId(),
      });
    } catch (err) {
      sendGrpcError(res, err, 'Create payment order failed');
    }
  };

  /**
   * Step 2 of booking: called with what Razorpay Checkout returned. The signature
   * proves the payment is real; the order's notes prove it was for this ride and
   * passenger; amount and people come from our own records, not the request.
   */
  paymentSuccess = async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const passengerId = req.user!.userId;
      const { orderId, paymentId, signature } = req.body ?? {};

      if (!isValidPaymentSignature(orderId, paymentId, signature)) {
        return res.status(StatusCode.BadRequest).json({ message: 'Payment verification failed' });
      }

      const order = await getRazorpay().orders.fetch(orderId);
      if (String(order.notes?.rideId) !== id || String(order.notes?.passengerId) !== passengerId) {
        return res
          .status(StatusCode.BadRequest)
          .json({ message: 'Payment does not match this booking' });
      }

      const [ride, passenger] = await Promise.all([findRide(id), findUser(passengerId)]);
      if (!ride) return res.status(StatusCode.NotFound).json({ message: 'RideNotFound' });
      const rider = await findUser(ride.riderId);
      if (!passenger || !rider) {
        return res.status(StatusCode.NotFound).json({ message: 'UserNotFound' });
      }

      const result = await grpcCall<{ message: string }>(RideService, 'PaymentSuccess', {
        id,
        amount: Number(order.amount),
        paymentType: 'onlinePayment',
        paymentId,
        orderId,
        passengerId,
        passengerName: passenger.name,
        passengerPhone: passenger.phoneNumber,
        passengerImage: passenger.userImage,
        passengerEmail: passenger.email,
        riderId: rider._id,
        riderName: rider.name,
        riderEmail: rider.email,
        riderPhone: rider.phoneNumber,
      });
      res.status(StatusCode.OK).json(result);
    } catch (err) {
      sendGrpcError(res, err, 'Payment confirmation failed');
    }
  };

  /** The driver edits their ride. Only the editable fields are forwarded, and the driver is the caller. */
  updateRide = async (req: Request, res: Response) => {
    try {
      const { rideDate, rideTime, numSeats, pricePerSeat, car, additionalInfo } = req.body ?? {};
      const result = await grpcCall<{ message: string; reason?: string }>(
        RideService,
        'UpdateRide',
        {
          id: req.params.id,
          requesterId: req.user!.userId,
          rideDate: String(rideDate ?? ''),
          rideTime: String(rideTime ?? ''),
          numSeats: Number(numSeats),
          pricePerSeat: Number(pricePerSeat),
          car: String(car ?? ''),
          additionalInfo: String(additionalInfo ?? ''),
        },
      );
      const status =
        result.message === 'success'
          ? StatusCode.OK
          : result.message === 'Forbidden'
            ? StatusCode.Forbidden
            : result.message === 'Ride not found'
              ? StatusCode.NotFound
              : result.reason === 'conflict'
                ? StatusCode.Conflict
                : StatusCode.BadRequest;
      res.status(status).json(result);
    } catch (err) {
      sendGrpcError(res, err, 'UpdateRide failed');
    }
  };

  /**
   * The caller gives up their seats on a ride; the Ride Service applies the
   * refund policy and emails the driver, whose address only the User Service has.
   */
  cancelBooking = async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      // Best-effort: without the driver's address the cancellation still goes ahead.
      const ride = await findRide(id).catch(() => undefined);
      const driver = ride ? await findUser(ride.riderId).catch(() => undefined) : undefined;
      const result = await grpcCall<{ message: string; reason?: string }>(
        RideService,
        'CancelBooking',
        {
          id,
          passengerId: req.user!.userId,
          riderName: driver?.name ?? '',
          riderEmail: driver?.email ?? '',
        },
      );
      const status =
        result.message === 'success'
          ? StatusCode.OK
          : result.message === 'Ride not found' || result.message === 'Booking not found'
            ? StatusCode.NotFound
            : result.reason === 'conflict'
              ? StatusCode.Conflict
              : StatusCode.BadRequest;
      res.status(status).json(result);
    } catch (err) {
      sendGrpcError(res, err, 'CancelBooking failed');
    }
  };

  cancelRide = async (req: Request, res: Response) => {
    try {
      const result = await grpcCall<{ message: string }>(RideService, 'CancelRide', {
        id: req.params.id,
        requesterId: req.user!.userId,
      });
      const status =
        result.message === 'success'
          ? StatusCode.OK
          : result.message === 'Forbidden'
            ? StatusCode.Forbidden
            : result.message === 'Ride not found'
              ? StatusCode.NotFound
              : StatusCode.Conflict;
      res.status(status).json(result);
    } catch (err) {
      sendGrpcError(res, err, 'CancelRide failed');
    }
  };
}
