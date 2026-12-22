import { env } from '../config/env';
import { createClient } from './loader';

export const AuthService = createClient('auth.proto', 'auth', 'Auth', env.AUTH_SERVICE_ADDR);
