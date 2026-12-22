import { Request, Response } from 'express';
import { AuthService } from '../../grpc/auth.client';
import { GrpcCallError, grpcCall, httpStatusFor } from '../../grpc/call';
import { Tokens } from '../../interfaces/interface';
import { logger } from '../../observability/logger';

/** POST /api/auth/refresh  { token: <refresh token> }  ->  new access/refresh pair */
export const refreshToken = async (req: Request, res: Response): Promise<void> => {
  const token: string | undefined = req.body?.token;
  if (!token) {
    res.status(401).json({ success: false, message: 'Refresh token is missing' });
    return;
  }

  try {
    const tokens = await grpcCall<Tokens>(AuthService, 'RefreshToken', { token });
    res.status(200).json(tokens);
  } catch (err) {
    const status = httpStatusFor((err as GrpcCallError).code);
    if (status >= 500) logger.error('Refresh failed:', (err as Error).message);
    res
      .status(status === 403 ? 401 : status)
      .json({ success: false, message: 'Invalid refresh token' });
  }
};
