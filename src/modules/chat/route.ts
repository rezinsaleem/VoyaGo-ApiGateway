import express, { Router } from 'express';
import chatController from './controller';
import { authenticate } from '../../middlewares/auth';

const controller = new chatController();

const chatRoute: Router = express.Router();

chatRoute.use(authenticate('user'));

// History and inbox over REST; sending, read receipts and typing go over Socket.IO.
chatRoute.get('/inboxUsers', controller.getInboxUsers);
chatRoute.get('/messages', controller.getMessages);

export default chatRoute;
