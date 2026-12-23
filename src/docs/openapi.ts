/**
 * OpenAPI 3.1 description of the gateway's public HTTP API, served at /docs
 * (Swagger UI) and /docs/openapi.json. Hand-written: keep it next to the routes
 * when they change. The real-time chat API (Socket.IO) is described in
 * `info.description` because OpenAPI has no model for it.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const body = (schema: object) => ({ required: true, ...json(schema) });
const ok = (description: string, schema: object = ref('Message')) => ({
  description,
  ...json(schema),
});
const idParam = (description: string) => ({
  name: 'id',
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', example: '65f0c1e2a4b5c6d7e8f90123' },
});

const errors = {
  400: { $ref: '#/components/responses/BadRequest' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  429: { $ref: '#/components/responses/TooManyRequests' },
  503: { $ref: '#/components/responses/Unavailable' },
};
const userAuth = [{ userToken: [] }];
const adminAuth = [{ adminToken: [] }];

const strings = (...names: string[]) =>
  Object.fromEntries(names.map((n) => [n, { type: 'string' }]));

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'VoyaGo API Gateway',
    version: '1.0.0',
    description: [
      'Carpooling platform API. The gateway authenticates requests, applies rate limits and',
      'forwards to gRPC microservices (User, Auth, Ride, Chat).',
      '',
      '**Authentication.** Sign-in returns a short-lived access token (15 min) and a refresh',
      'token (7 days). Send `Authorization: Bearer <access token>`; exchange the refresh token',
      'at `POST /api/auth/refresh` (rotated on every use). Admin tokens last 8 hours and cannot be refreshed.',
      '',
      '**Account endpoints** answer `201` with a `message` the client switches on',
      '(`Success`, `InvalidCredentials`, `UserExist`, `blocked`, ...). HTTP errors are reserved for',
      'transport, auth and validation failures.',
      '',
      '**Tracing.** Every response carries `X-Request-Id` (yours, if you send a valid one), and',
      'the same id appears in the logs of every service that handled the request.',
      '',
      '**Real-time chat (Socket.IO, same origin).** Connect with `auth: { token, refreshToken }`.',
      'Client events: `send_message {to, text}` (ack `{ok, message} | {ok:false, error}`),',
      '`mark_read {from}`, `typing {to}`. Server events: `new_message`, `messages_read {by, at}`,',
      '`typing {from}`, `newTokens` (after a refresh during the handshake).',
      'Limited to 20 events per 10 seconds per connection.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This gateway' }],
  tags: [
    { name: 'Account', description: 'Sign-up, sign-in and password reset' },
    { name: 'Profile', description: "The signed-in user's own account" },
    { name: 'Rides', description: 'Publish, search, book and cancel rides' },
    { name: 'Chat', description: 'Conversation history (live messages use Socket.IO)' },
    { name: 'Admin' },
    { name: 'System' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness probe',
        responses: {
          200: ok('Up', {
            type: 'object',
            properties: { status: { const: 'ok' }, uptime: { type: 'number' } },
          }),
        },
      },
    },

    // ----------------------------------------------------------------- account
    '/api/user/signupOtp': {
      post: {
        tags: ['Account'],
        summary: 'Email a sign-up code',
        description: '4-digit code, valid 10 minutes, 5 attempts. Rate limited.',
        requestBody: body({
          type: 'object',
          required: ['name', 'email'],
          properties: strings('name', 'email'),
        }),
        responses: { 201: ok('`success`, `UserExist` or a validation message'), 429: errors[429] },
      },
    },
    '/api/user/resendOtp': {
      post: {
        tags: ['Account'],
        summary: 'Send a new sign-up code (replaces the previous one)',
        requestBody: body({
          type: 'object',
          required: ['name', 'email'],
          properties: strings('name', 'email'),
        }),
        responses: { 201: ok('Same as signupOtp'), 429: errors[429] },
      },
    },
    '/api/user/registerUser': {
      post: {
        tags: ['Account'],
        summary: 'Create the account with the emailed code',
        requestBody: body({
          type: 'object',
          required: ['name', 'email', 'password', 'otp'],
          properties: {
            ...strings('name', 'email', 'phoneNumber', 'userImage'),
            password: { type: 'string', minLength: 8, maxLength: 128 },
            otp: { type: 'string', pattern: '^\\d{4}$' },
          },
        }),
        responses: {
          201: ok('`Success` with a session, or the reason', ref('Session')),
          429: errors[429],
        },
      },
    },
    '/api/user/loginUser': {
      post: {
        tags: ['Account'],
        summary: 'Sign in with email and password',
        description: 'Unknown email and wrong password both answer `InvalidCredentials`.',
        requestBody: body({
          type: 'object',
          required: ['email', 'password'],
          properties: strings('email', 'password'),
        }),
        responses: {
          201: ok('`Success`, `InvalidCredentials` or `blocked`', ref('Session')),
          429: errors[429],
        },
      },
    },
    '/api/user/googleLoginUser': {
      post: {
        tags: ['Account'],
        summary: 'Sign in with a Google ID token',
        description:
          'The credential from Google Identity Services, verified server-side against GOOGLE_CLIENT_ID.',
        requestBody: body({
          type: 'object',
          required: ['credential'],
          properties: strings('credential'),
        }),
        responses: {
          201: ok('`Success`, `UserNotFound` or `blocked`', ref('Session')),
          429: errors[429],
        },
      },
    },
    '/api/user/forgotPassOtp': {
      post: {
        tags: ['Account'],
        summary: 'Email a password-reset code',
        description: 'Always answers `success`, whether or not the email is registered.',
        requestBody: body({ type: 'object', required: ['email'], properties: strings('email') }),
        responses: { 201: ok('`success`'), 429: errors[429] },
      },
    },
    '/api/user/otpVerify': {
      post: {
        tags: ['Account'],
        summary: 'Exchange the reset code for a reset token',
        requestBody: body({
          type: 'object',
          required: ['email', 'otp'],
          properties: strings('email', 'otp'),
        }),
        responses: {
          201: ok('`success` with a single-use token valid 10 minutes', {
            type: 'object',
            properties: { message: { type: 'string' }, resetToken: { type: 'string' } },
          }),
          429: errors[429],
        },
      },
    },
    '/api/user/updatePassword': {
      post: {
        tags: ['Account'],
        summary: 'Set a new password with the reset token',
        requestBody: body({
          type: 'object',
          required: ['email', 'password', 'resetToken'],
          properties: strings('email', 'password', 'resetToken'),
        }),
        responses: { 201: ok('`success`, or why not'), 429: errors[429] },
      },
    },
    '/api/user/isBlocked/{id}': {
      get: {
        tags: ['Account'],
        summary: 'Whether an account is blocked',
        parameters: [idParam('User id')],
        responses: { 200: ok('`Blocked`, `UnBlocked` or `No User Found`') },
      },
    },
    '/api/auth/refresh': {
      post: {
        tags: ['Account'],
        summary: 'Exchange a refresh token for a new pair',
        description: 'The refresh token is rotated: use the new one next time. Users only.',
        requestBody: body({ type: 'object', required: ['token'], properties: strings('token') }),
        responses: {
          200: ok('New tokens', {
            type: 'object',
            properties: { access_token: { type: 'string' }, refresh_token: { type: 'string' } },
          }),
          401: errors[401],
          429: errors[429],
        },
      },
    },

    // ----------------------------------------------------------------- profile
    '/api/user/updateProfile/{id}': {
      post: {
        tags: ['Profile'],
        summary: 'Update name, phone and photo',
        security: userAuth,
        parameters: [idParam('Must be the signed-in user')],
        requestBody: {
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  ...strings('name', 'phoneNumber'),
                  userImage: { type: 'string', format: 'binary' },
                },
              },
            },
          },
        },
        responses: {
          201: ok('Updated profile', { type: 'object' }),
          401: errors[401],
          403: errors[403],
        },
      },
    },
    '/api/user/changePassword/{id}': {
      post: {
        tags: ['Profile'],
        summary: 'Change password (requires the current one)',
        security: userAuth,
        parameters: [idParam('Must be the signed-in user')],
        requestBody: body({
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: strings('currentPassword', 'newPassword'),
        }),
        responses: { 200: ok('Result message'), 401: errors[401], 403: errors[403] },
      },
    },
    '/api/user/verifyUser/{id}': {
      post: {
        tags: ['Profile'],
        summary: 'Submit an ID document for driver verification',
        security: userAuth,
        parameters: [idParam('Must be the signed-in user')],
        requestBody: {
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  ...strings('govIdType', 'govIdNumber'),
                  document: { type: 'string', format: 'binary' },
                },
              },
            },
          },
        },
        responses: {
          201: ok('Submitted; `isVerified` becomes `pending`'),
          401: errors[401],
          403: errors[403],
        },
      },
    },

    // ------------------------------------------------------------------- rides
    '/api/ride/publishRide': {
      post: {
        tags: ['Rides'],
        summary: 'Publish a ride as the signed-in driver',
        description:
          'The driver is always the signed-in user; any `riderId` in the body is ignored.',
        security: userAuth,
        requestBody: body({
          type: 'object',
          required: ['rideData'],
          properties: { rideData: ref('RideInput') },
        }),
        responses: {
          201: ok('`RideCreated` with its id, or why not', {
            type: 'object',
            properties: { message: { type: 'string' }, rideId: { type: 'string' } },
          }),
          401: errors[401],
        },
      },
    },
    '/api/ride/search-rides': {
      post: {
        tags: ['Rides'],
        summary: 'Find rides near a route on a day',
        description:
          'Available rides that day whose start and end are each within 30 km of yours, nearest first. ' +
          "Your own rides are excluded; passengers' phone numbers are never included.",
        security: userAuth,
        requestBody: body({
          type: 'object',
          required: ['start_lat', 'start_lng', 'end_lat', 'end_lng', 'date'],
          properties: {
            start_lat: { type: 'number', minimum: -90, maximum: 90, example: 9.9312 },
            start_lng: { type: 'number', minimum: -180, maximum: 180, example: 76.2673 },
            end_lat: { type: 'number', minimum: -90, maximum: 90, example: 10.5276 },
            end_lng: { type: 'number', minimum: -180, maximum: 180, example: 76.2144 },
            ...strings('start_address', 'end_address'),
            date: { type: 'string', format: 'date', example: '2030-05-10' },
          },
        }),
        responses: {
          200: ok('Matching rides', { type: 'array', items: ref('SearchResult') }),
          401: errors[401],
        },
      },
    },
    '/api/ride/getRide/{id}': {
      get: {
        tags: ['Rides'],
        summary: 'Ride details',
        description: "Passengers' phone numbers are included only for the ride's driver.",
        security: userAuth,
        parameters: [idParam('Ride id')],
        responses: {
          200: ok('The ride', ref('Ride')),
          401: errors[401],
          404: { description: 'RideNotFound' },
        },
      },
    },
    '/api/ride/payment/{id}': {
      post: {
        tags: ['Rides'],
        summary: 'Start booking a seat: create a Razorpay order',
        description:
          "The amount is the ride's price per seat, set by the server. The order is bound to this ride and " +
          'passenger, and checked again on confirmation.',
        security: userAuth,
        parameters: [idParam('Ride id')],
        responses: {
          200: ok('Order for Razorpay Checkout', {
            type: 'object',
            properties: {
              id: { type: 'string', example: 'order_Nx1...' },
              amount: { type: 'integer', description: 'In paise' },
              currency: { const: 'INR' },
              key: { type: 'string', description: 'Razorpay key id for Checkout' },
            },
          }),
          400: { description: 'Your own ride' },
          401: errors[401],
          404: { description: 'RideNotFound' },
          409: { description: 'Ride is full or no longer available' },
          503: { description: 'Payments are not configured in this environment' },
        },
      },
    },
    '/api/ride/paymentSuccess/{id}': {
      post: {
        tags: ['Rides'],
        summary: 'Confirm the booking with what Razorpay Checkout returned',
        description:
          'Verifies the HMAC signature, then that the order belongs to this ride and passenger. Booking is ' +
          'atomic (no overbooking) and idempotent per payment: retrying is safe. If the ride filled up ' +
          'meanwhile, the payment is refunded.',
        security: userAuth,
        parameters: [idParam('Ride id')],
        requestBody: body({
          type: 'object',
          required: ['orderId', 'paymentId', 'signature'],
          properties: {
            orderId: { type: 'string', description: 'razorpay_order_id' },
            paymentId: { type: 'string', description: 'razorpay_payment_id' },
            signature: { type: 'string', description: 'razorpay_signature' },
          },
        }),
        responses: {
          200: ok('`success`, or why the booking failed (refunded)'),
          400: {
            description: 'Payment verification failed, or the payment is for another booking',
          },
          401: errors[401],
        },
      },
    },
    '/api/ride/my-rides': {
      get: {
        tags: ['Rides'],
        summary: 'Your ride history: rides you drive and rides you booked, newest first',
        description:
          'At most 100 rides. Booked rides name the driver; other passengers are never included.',
        security: userAuth,
        responses: {
          200: ok('Rides', { type: 'array', items: ref('UserRide') }),
          401: errors[401],
        },
      },
    },
    '/api/ride/updateRide/{id}': {
      put: {
        tags: ['Rides'],
        summary: 'Edit a ride you are driving',
        description:
          'Send every field. The route cannot change. Once anyone has booked, the price and the day are fixed and seats cannot drop below those booked. A booking made while you edit makes the save fail with 409.',
        security: userAuth,
        parameters: [idParam('Ride id')],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['rideDate', 'rideTime', 'numSeats', 'pricePerSeat', 'car'],
                properties: {
                  rideDate: { type: 'string', format: 'date', example: '2030-05-10' },
                  rideTime: { type: 'string', example: '06:30 AM' },
                  numSeats: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 8,
                    description: 'Seats offered in total, booked ones included',
                  },
                  pricePerSeat: { type: 'number', exclusiveMinimum: 0 },
                  car: { type: 'string' },
                  additionalInfo: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: ok('`success`, how many passengers are booked, and whether the time or day moved', {
            type: 'object',
            properties: {
              message: { type: 'string' },
              seatsBooked: { type: 'integer' },
              scheduleChanged: { type: 'boolean' },
            },
          }),
          400: {
            description: 'A value is invalid or locked by a booking',
            ...json(ref('Message')),
          },
          401: errors[401],
          403: { description: 'Not your ride' },
          404: { description: 'Ride not found' },
          409: {
            description:
              'Cancelled, already left, clashes with another of your rides, or someone booked meanwhile',
          },
        },
      },
    },
    '/api/ride/cancelBooking/{id}': {
      post: {
        tags: ['Rides'],
        summary: 'Cancel your booking on a ride',
        description:
          'Releases every seat you hold on the ride. Until 24 hours before departure (Indian time) every paid seat is refunded in full; after that you can still cancel, without a refund.',
        security: userAuth,
        parameters: [idParam('Ride id')],
        responses: {
          200: ok('`success`, and whether a refund is on its way', {
            type: 'object',
            properties: {
              message: { type: 'string' },
              seatsReleased: { type: 'integer' },
              refundable: { type: 'boolean' },
              refundAmount: { type: 'integer', description: 'Paise being refunded' },
              refundsPending: {
                type: 'integer',
                description: 'Refunds that failed for now; retried automatically',
              },
            },
          }),
          401: errors[401],
          404: { description: 'Ride not found, or you have no booking on it' },
          409: {
            description:
              'The ride has left, the driver cancelled it, or your booking changed meanwhile',
          },
        },
      },
    },
    '/api/ride/cancelRide/{id}': {
      put: {
        tags: ['Rides'],
        summary: 'Cancel a ride you are driving',
        description:
          'Every paid seat is refunded in full to the passenger, and the ledger entries of those bookings are reversed. A refund that fails now is retried automatically.',
        security: userAuth,
        parameters: [idParam('Ride id')],
        responses: {
          200: ok('`success`, with how the refunds went', {
            type: 'object',
            properties: {
              message: { type: 'string' },
              refunded: { type: 'integer', description: 'Paid seats refunded now' },
              refundsPending: {
                type: 'integer',
                description: 'Refunds that failed for now; retried automatically',
              },
            },
          }),
          401: errors[401],
          403: { description: 'Not your ride' },
          404: { description: 'Ride not found' },
          409: { description: 'Already cancelled' },
        },
      },
    },

    // -------------------------------------------------------------------- chat
    '/api/chat/inboxUsers': {
      get: {
        tags: ['Chat'],
        summary: 'Your conversations, newest first',
        security: userAuth,
        responses: {
          200: ok('Conversations', { type: 'array', items: ref('Conversation') }),
          401: errors[401],
        },
      },
    },
    '/api/chat/messages': {
      get: {
        tags: ['Chat'],
        summary: 'A page of messages with one user, oldest first',
        security: userAuth,
        parameters: [
          {
            name: 'userId',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            description: 'The other user',
          },
          {
            name: 'before',
            in: 'query',
            schema: { type: 'string' },
            description: 'Id of the oldest message you already have; omit for the latest page',
          },
          {
            name: 'limit',
            in: 'query',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
          },
        ],
        responses: {
          200: ok('One page', {
            type: 'object',
            properties: {
              messages: { type: 'array', items: ref('ChatMessage') },
              hasMore: { type: 'boolean' },
            },
          }),
          400: errors[400],
          401: errors[401],
        },
      },
    },

    // ------------------------------------------------------------------- admin
    '/api/admin/adminLogin': {
      post: {
        tags: ['Admin'],
        summary: 'Admin sign-in',
        requestBody: body({
          type: 'object',
          required: ['email', 'password'],
          properties: strings('email', 'password'),
        }),
        responses: {
          201: ok('`Success` with an 8-hour token, or `Invalid Credentials`', {
            type: 'object',
            properties: strings('message', 'name', 'token'),
          }),
          429: errors[429],
        },
      },
    },
    '/api/admin/getUsers': {
      get: {
        tags: ['Admin'],
        summary: 'All users',
        security: adminAuth,
        responses: {
          200: ok('Users', { type: 'array', items: ref('User') }),
          401: errors[401],
          403: errors[403],
        },
      },
    },
    '/api/admin/getUser/{id}': {
      get: {
        tags: ['Admin'],
        summary: 'One user, with verification details',
        security: adminAuth,
        parameters: [idParam('User id')],
        responses: { 200: ok('User', ref('User')), 401: errors[401], 403: errors[403] },
      },
    },
    '/api/admin/users/{id}/block-unblock': {
      put: {
        tags: ['Admin'],
        summary: 'Block or unblock an account',
        security: adminAuth,
        parameters: [idParam('User id')],
        requestBody: body({
          type: 'object',
          required: ['accountStatus'],
          properties: { accountStatus: { enum: ['Blocked', 'UnBlocked'] } },
        }),
        responses: { 200: ok('Result message'), 401: errors[401], 403: errors[403] },
      },
    },
    '/api/admin/user/{id}/verification': {
      post: {
        tags: ['Admin'],
        summary: 'Approve or reject a verification request',
        description: 'The user is emailed the decision.',
        security: adminAuth,
        parameters: [idParam('User id')],
        requestBody: body({
          type: 'object',
          required: ['action'],
          properties: { action: { enum: ['accepted', 'rejected'] }, reason: { type: 'string' } },
        }),
        responses: { 200: ok('Result message'), 401: errors[401], 403: errors[403] },
      },
    },
    '/api/admin/getRides': {
      get: {
        tags: ['Admin'],
        summary: 'All rides',
        security: adminAuth,
        responses: {
          200: ok('Rides', { type: 'array', items: ref('Ride') }),
          401: errors[401],
          403: errors[403],
        },
      },
    },
  },

  components: {
    securitySchemes: {
      userToken: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'User access token',
      },
      adminToken: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Admin access token',
      },
    },
    responses: {
      BadRequest: { description: 'Invalid input', ...json(ref('Message')) },
      Unauthorized: { description: 'Missing, invalid or expired token', ...json(ref('Message')) },
      Forbidden: { description: 'Wrong role, or not your resource', ...json(ref('Message')) },
      TooManyRequests: { description: 'Rate limit exceeded' },
      Unavailable: { description: 'A downstream service is unavailable', ...json(ref('Message')) },
    },
    schemas: {
      Message: {
        type: 'object',
        required: ['message'],
        properties: { message: { type: 'string' } },
      },
      Session: {
        type: 'object',
        properties: {
          message: { type: 'string', example: 'Success' },
          token: { type: 'string', description: 'Access token (15 minutes)' },
          refreshToken: { type: 'string', description: 'Refresh token (7 days, rotated)' },
          _id: { type: 'string' },
          ...strings('name', 'email', 'phoneNumber', 'image'),
          isVerified: { enum: ['false', 'pending', 'true', 'rejected'] },
        },
      },
      User: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          ...strings('name', 'email', 'phoneNumber', 'userImage'),
          accountStatus: { enum: ['UnBlocked', 'Blocked'] },
          isVerified: { type: 'string' },
          verificationDetails: {
            type: 'object',
            properties: strings('govIdType', 'govIdNumber', 'document'),
          },
        },
      },
      RideInput: {
        type: 'object',
        required: [
          'start_lat',
          'start_lng',
          'end_lat',
          'end_lng',
          'numSeats',
          'rideDate',
          'rideTime',
          'pricePerSeat',
        ],
        properties: {
          start_lat: { type: 'number' },
          start_lng: { type: 'number' },
          end_lat: { type: 'number' },
          end_lng: { type: 'number' },
          ...strings(
            'start_address',
            'end_address',
            'routeName',
            'distance',
            'duration',
            'car',
            'additionalInfo',
          ),
          numSeats: { type: 'integer', minimum: 1 },
          rideDate: { type: 'string', format: 'date-time' },
          rideTime: { type: 'string', example: '09:00 AM' },
          pricePerSeat: { type: 'number', minimum: 0 },
        },
      },
      Passenger: {
        type: 'object',
        properties: {
          ...strings('id', 'name', 'image'),
          phoneNumber: { type: 'string', description: 'Driver only' },
        },
      },
      Ride: {
        allOf: [
          ref('RideInput'),
          {
            type: 'object',
            properties: {
              _id: { type: 'string' },
              riderId: { type: 'string' },
              status: { enum: ['available', 'cancelled'] },
              passengers: { type: 'array', items: ref('Passenger') },
            },
          },
        ],
      },
      SearchResult: {
        allOf: [
          ref('Ride'),
          {
            type: 'object',
            properties: {
              startDistance: { type: 'number', description: 'km from your start' },
              endDistance: { type: 'number', description: 'km from your destination' },
              riderDetails: {
                type: 'object',
                properties: {
                  ...strings('_id', 'name', 'userImage', 'isVerified', 'email', 'phoneNumber'),
                },
              },
            },
          },
        ],
      },
      UserRide: {
        type: 'object',
        properties: {
          ...strings('_id', 'start_address', 'end_address', 'rideTime', 'duration', 'riderId'),
          role: { type: 'string', enum: ['driver', 'passenger'] },
          rideDate: {
            type: 'string',
            format: 'date-time',
            description: 'The day, at UTC midnight',
          },
          pricePerSeat: { type: 'number' },
          seatsLeft: { type: 'integer' },
          seatsBooked: { type: 'integer' },
          mySeats: { type: 'integer', description: 'Seats you booked; 0 when you drive' },
          bookingCancelled: { type: 'boolean', description: 'You cancelled this booking yourself' },
          refundStatus: {
            type: 'string',
            enum: ['', 'pending', 'processing', 'refunded', 'failed'],
            description: 'On a cancelled ride you booked: where your refund stands',
          },
          status: { type: 'string', enum: ['available', 'cancelled'] },
          driver: {
            type: 'object',
            description: 'Only on rides you booked',
            properties: strings('_id', 'name', 'userImage', 'isVerified'),
          },
        },
      },
      Conversation: {
        type: 'object',
        properties: {
          ...strings('id', 'name', 'userImage', 'lastMessage'),
          lastMessageAt: { type: 'string', format: 'date-time' },
          unreadCount: { type: 'integer' },
        },
      },
      ChatMessage: {
        type: 'object',
        properties: {
          ...strings('id', 'senderId', 'receiverId', 'text'),
          createdAt: { type: 'string', format: 'date-time' },
          readAt: { type: 'string', description: 'ISO time, or empty if unread' },
        },
      },
    },
  },
} as const;
