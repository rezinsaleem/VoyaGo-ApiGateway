import { Request, Response } from 'express';
import { StatusCode } from '../../interfaces/enum';
import { ChatService } from '../../grpc/chat.client';
import { UserService } from '../../grpc/user.client';
import { GrpcCallError, grpcCall, httpStatusFor } from '../../grpc/call';
import { logger } from '../../observability/logger';

export interface ChatMessage {
  id: string;
  senderId: string;
  receiverId: string;
  text: string;
  createdAt: string;
  readAt: string;
}

interface Conversation {
  otherUserId: string;
  lastMessage: ChatMessage;
  unreadCount: number;
}

interface UserSummary {
  _id: string;
  name: string;
  userImage: string;
}

function sendError(res: Response, err: unknown, context: string): void {
  const grpcErr = err as GrpcCallError;
  const status = httpStatusFor(grpcErr?.code);
  if (status >= 500) logger.error(`${context}:`, grpcErr?.message);
  res.status(status).json({
    message:
      status === 400 ? grpcErr.details : status >= 500 ? 'Internal Server Error' : grpcErr.message,
  });
}

export default class chatController {
  /** GET /api/chat/inboxUsers: the signed-in user's conversations, newest first. */
  getInboxUsers = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { conversations = [] } = await grpcCall<{ conversations: Conversation[] }>(
        ChatService,
        'GetConversations',
        { userId },
      );
      if (conversations.length === 0) {
        res.status(StatusCode.OK).json([]);
        return;
      }

      // Names and photos live in the User Service; fetch them in one call.
      const { users = [] } = await grpcCall<{ users: UserSummary[] }>(
        UserService,
        'GetUsersByRides',
        {
          riderIds: conversations.map((c) => c.otherUserId),
        },
      );
      const byId = new Map(users.map((u) => [u._id, u]));

      res.status(StatusCode.OK).json(
        conversations
          .filter((c) => byId.has(c.otherUserId))
          .map((c) => ({
            id: c.otherUserId,
            name: byId.get(c.otherUserId)!.name,
            userImage: byId.get(c.otherUserId)!.userImage,
            lastMessage: c.lastMessage.text,
            lastMessageAt: c.lastMessage.createdAt,
            unreadCount: c.unreadCount,
          })),
      );
    } catch (err) {
      sendError(res, err, 'GetConversations failed');
    }
  };

  /** GET /api/chat/messages?userId=<other user>&before=<message id>&limit=<n> */
  getMessages = async (req: Request, res: Response): Promise<void> => {
    try {
      const { userId: otherUserId, before, limit } = req.query;
      const page = await grpcCall<{ messages: ChatMessage[]; hasMore: boolean }>(
        ChatService,
        'GetMessages',
        {
          userId: req.user!.userId, // always the signed-in user's side of the conversation
          otherUserId: String(otherUserId ?? ''),
          before: before ? String(before) : '',
          limit: limit ? Number(limit) : 0,
        },
      );
      res.status(StatusCode.OK).json({ messages: page.messages ?? [], hasMore: page.hasMore });
    } catch (err) {
      sendError(res, err, 'GetMessages failed');
    }
  };
}
