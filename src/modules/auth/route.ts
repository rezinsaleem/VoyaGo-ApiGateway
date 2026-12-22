import express, { Router } from 'express';
import { refreshToken } from './controller';
import { authLimiter } from '../../utils/rateLimit';

const authRoute: Router = express.Router();

authRoute.post('/refresh', authLimiter, refreshToken);

export default authRoute;
