import { RideService } from '../../grpc/ride.client';
import { UserService } from '../../grpc/user.client';
import { grpcCall, relay } from '../../grpc/call';
import { StatusCode } from '../../interfaces/enum';
import { AdminAuthResponse, Rides, User } from '../../interfaces/interface';
import { logger } from '../../observability/logger';

type Message = { message: string };

export default class AdminController {
  adminLogin = relay(
    'AdminLogin',
    (req) => grpcCall<AdminAuthResponse>(UserService, 'AdminLogin', req.body),
    StatusCode.Created,
  );

  getUsers = relay('GetUsers', async () => {
    const { users = [] } = await grpcCall<{ users?: User[] }>(UserService, 'GetUsers', {});
    return users;
  });

  getUser = relay('GetUser', (req) =>
    grpcCall<User>(UserService, 'GetUser', { id: req.params.id }),
  );

  userBlock = relay('BlockUser', (req) => {
    const { accountStatus } = req.body ?? {};
    logger.info({ targetUserId: req.params.id, accountStatus }, 'Admin changed account status');
    return grpcCall<Message>(UserService, 'BlockUser', { id: req.params.id, accountStatus });
  });

  // id comes last so a body field can't redirect the decision to another user.
  userVerification = relay('UserVerification', (req) =>
    grpcCall<Message>(UserService, 'userVerification', { ...req.body, id: req.params.id }),
  );

  getRides = relay('GetRides', async () => {
    const { rides = [] } = await grpcCall<{ rides?: Rides[] }>(RideService, 'GetRides', {});
    return rides;
  });
}
