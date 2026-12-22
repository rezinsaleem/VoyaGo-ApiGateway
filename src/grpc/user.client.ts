import { env } from '../config/env';
import { createClient } from './loader';

export const UserService = createClient('user.proto', 'user', 'User', env.USER_SERVICE_ADDR);
