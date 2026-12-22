import express, { Router } from 'express';
import userController from './controller';
import upload from '../../middlewares/multer';
import { authenticate, requireSelf } from '../../middlewares/auth';
import { authLimiter } from '../../utils/rateLimit';

const controller = new userController();

const userRoute: Router = express.Router();

// Public: sign-up, sign-in and password reset (rate limited)
userRoute.post('/signupOtp', authLimiter, controller.signupOtp);
userRoute.post('/resendOtp', authLimiter, controller.resendOtp);
userRoute.post('/registerUser', authLimiter, controller.registerUser);
userRoute.post('/loginUser', authLimiter, controller.loginUser);
userRoute.post('/googleLoginUser', authLimiter, controller.googleLoginUser);
userRoute.post('/forgotPassOtp', authLimiter, controller.forgotPassOtp);
userRoute.post('/otpVerify', authLimiter, controller.otpVerify);
userRoute.post('/updatePassword', authLimiter, controller.updatePassword);
userRoute.get('/isBlocked/:id', controller.isBlocked);

// Signed-in user, acting on their own account only
const self = [authenticate('user'), requireSelf('id')];
userRoute.post('/verifyUser/:id', ...self, upload.single('document'), controller.verifyUser);
userRoute.post('/updateProfile/:id', ...self, upload.single('userImage'), controller.updateUser);
userRoute.post('/changePassword/:id', ...self, controller.changePassword);

export default userRoute;
