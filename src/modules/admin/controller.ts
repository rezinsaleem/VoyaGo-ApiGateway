import { Request, Response } from 'express';
import { StatusCode } from "../../interfaces/enum";
import { UserService } from "../../grpc/user.client";
import { AdminAuthResponse, Rides, User } from '../../interfaces/interface';
import { RideService } from '../../grpc/ride.client';
import { logger } from '../../observability/logger';


export default class AdminController {
  adminLogin = (req: Request, res: Response) => {
    try {
      UserService.AdminLogin(req.body, (err: any, result: AdminAuthResponse) => {
        if (err) {
          res.status(StatusCode.BadRequest).json({ message: err });
        } else {
          res.status(StatusCode.Created).json(result);
        }
      });
    } catch (error) {
      logger.error(error);
      res
        .status(StatusCode.InternalServerError)
        .json({ message: 'Internal Server Error' });
    }
  };

  getUsers = async (req: Request, res: Response) => {
    try {
      UserService.GetUsers({}, (err: any, result: { users: User[] }) => {
        if (err) {
          return res.status(StatusCode.BadRequest).json({ message: err.message });
        }
        if (result) { 
          return res.status(StatusCode.OK).json(result.users); 
        }
        return res.status(StatusCode.NotFound).json({ message: 'NoUsersFound' });
      });
    } catch (error) {
      logger.error(error);
      res.status(StatusCode.InternalServerError).json({ message: 'Internal Server Error' });
    }
  };

  userBlock = async (req: Request, res: Response) => {
    try {
      const {id} = req.params
      const {accountStatus} = req.body
      logger.info({ targetUserId: id, accountStatus }, "Admin changed account status");
      UserService.BlockUser({id, accountStatus}, (err: any, result: { message: string}) => {
        if (err) {
          logger.error(err)
          return res.status(StatusCode.BadRequest).json({ message: err.message });
        }
        if (result) { 
          return res.status(StatusCode.OK).json(result); 
        }
        return res.status(StatusCode.NotFound).json({ message: 'UserNotFound' });
      });
    } catch (error) {
      logger.error(error);
      res.status(StatusCode.InternalServerError).json({ message: 'Internal Server Error' });
    }
  };

  getUser  = async (req: Request, res: Response) => {
    try {
      const {id} = req.params
      UserService.GetUser({id}, (err: any, result: { user: User}) => {
        if (err) {
          logger.error(err)
          return res.status(StatusCode.BadRequest).json({ message: err.message });
        }
        if (result) { 
          return res.status(StatusCode.OK).json(result); 
        }
        return res.status(StatusCode.NotFound).json({ message: 'UserNotFound' });
      });
    } catch (error) {
      logger.error(error);
      res.status(StatusCode.InternalServerError).json({ message: 'Internal Server Error' });
    }
  };

  userVerification = async (req: Request, res: Response) => {
    try {
      const {id} = req.params
      UserService.userVerification({id, ...req.body}, (err: any, result: { message: string}) => {
        if (err) {
          logger.error(err)
          return res.status(StatusCode.BadRequest).json({ message: err.message });
        }
        if (result) { 
          return res.status(StatusCode.OK).json(result); 
        }
        return res.status(StatusCode.NotFound).json({ message: 'UserNotFound' });
      });
    } catch (error) {
      logger.error(error);
      res.status(StatusCode.InternalServerError).json({ message: 'Internal Server Error' });
    }
  };

  getRides = async (req: Request, res: Response) => {
    try {
      RideService.GetRides({}, (err: any, result: { rides: Rides[] }) => {
        if (err) {
          return res.status(StatusCode.BadRequest).json({ message: err.message });
        }
        if (result) { 
          return res.status(StatusCode.OK).json(result.rides); 
        }
        return res.status(StatusCode.NotFound).json({ message: 'NoRidesFound' });
      });
    } catch (error) {
      logger.error(error);
      res.status(StatusCode.InternalServerError).json({ message: 'Internal Server Error' });
    }
  };
 

}