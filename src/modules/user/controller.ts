import { Request } from 'express';
import { UserService } from '../../grpc/user.client';
import { grpcCall, relay } from '../../grpc/call';
import { StatusCode } from '../../interfaces/enum';
import { AuthResponse, UpdateUser } from '../../interfaces/interface';
import uploadToS3 from '../../services/s3';

type Message = { message: string };

const user = <T>(method: string, request: unknown) => grpcCall<T>(UserService, method, request);

/**
 * Public account endpoints answer 201 with a `message` the client switches on
 * (e.g. 'Success', 'InvalidCredentials', 'UserExist'); transport failures map
 * to HTTP errors via sendGrpcError.
 */
export default class userController {
  signupOtp = relay('SignupOtp', (req) => user<Message>('SignupOtp', req.body), StatusCode.Created);
  resendOtp = relay('ResendOtp', (req) => user<Message>('ResendOtp', req.body), StatusCode.Created);
  registerUser = relay(
    'RegisterUser',
    (req) => user<AuthResponse>('RegisterUser', req.body),
    StatusCode.Created,
  );
  loginUser = relay(
    'LoginUser',
    (req) => user<AuthResponse>('LoginUser', req.body),
    StatusCode.Created,
  );
  googleLoginUser = relay(
    'GoogleLoginUser',
    (req) => user<AuthResponse>('GoogleLoginUser', req.body),
    StatusCode.Created,
  );
  forgotPassOtp = relay(
    'ForgotPassOtp',
    (req) => user<Message>('ForgotPassOtp', req.body),
    StatusCode.Created,
  );
  otpVerify = relay('OtpVerify', (req) => user<Message>('OtpVerify', req.body), StatusCode.Created);
  updatePassword = relay(
    'UpdatePassword',
    (req) => user<Message>('UpdatePassword', req.body),
    StatusCode.Created,
  );

  isBlocked = relay('IsBlocked', (req) => user<Message>('IsBlocked', { id: req.params.id }));

  // The routes below run after requireSelf: :id is the signed-in user.
  changePassword = relay('ChangePassword', (req) =>
    user<Message>('ChangePassword', {
      id: req.params.id,
      currentPassword: req.body?.currentPassword,
      newPassword: req.body?.newPassword,
    }),
  );

  updateUser = relay(
    'UpdateUser',
    async (req: Request) => {
      const userImage = req.file ? await uploadToS3(req.file) : '';
      return user<{ user: UpdateUser }>('UpdateUser', {
        ...req.body,
        userImage,
        id: req.params.id,
      });
    },
    StatusCode.Created,
  );

  verifyUser = relay(
    'VerifyUser',
    async (req: Request) => {
      const verifyDocument = req.file ? await uploadToS3(req.file) : '';
      return user<{ message: string; isVerified: string }>('VerifyUser', {
        ...req.body,
        verifyDocument,
        id: req.params.id,
      });
    },
    StatusCode.Created,
  );
}
