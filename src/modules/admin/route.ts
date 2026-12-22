import express, { Router } from 'express';
import AdminController from './controller';
import { authenticate } from '../../middlewares/auth';
import { authLimiter } from '../../utils/rateLimit';

const adminRoute: Router = express.Router();

const controller = new AdminController();
const admin = authenticate('admin');

adminRoute.post('/adminLogin', authLimiter, controller.adminLogin);
adminRoute.get('/getUsers', admin, controller.getUsers);
adminRoute.put('/users/:id/block-unblock', admin, controller.userBlock);
adminRoute.get('/getUser/:id', admin, controller.getUser);
adminRoute.post('/user/:id/verification', admin, controller.userVerification);

adminRoute.get('/getRides', admin, controller.getRides);

export default adminRoute;
