import { env } from '../config/env';
import { createClient } from './loader';

export const ChatService = createClient('chat.proto', 'chat', 'Chat', env.CHAT_SERVICE_ADDR);
