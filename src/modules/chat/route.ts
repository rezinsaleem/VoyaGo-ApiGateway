import express, { Router } from 'express';
import chatController from './controller';
import { authenticate } from '../../middlewares/auth';

const controller = new chatController();

const chatRoute: Router = express.Router();

chatRoute.get('/inboxUsers', authenticate('user'), controller.getInboxUsers);

export default chatRoute;
