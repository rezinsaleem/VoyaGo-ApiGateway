import express, { Router } from 'express';
import rideController from './controller';
import { authenticate } from '../../middlewares/auth';

const controller = new rideController();

const rideRoute: Router = express.Router();

// Every ride endpoint acts as the signed-in user (see req.user in the controller).
rideRoute.use(authenticate('user'));

rideRoute.post('/publishRide', controller.publishRide);
rideRoute.get('/getRide/:id', controller.getRide);
rideRoute.post('/search-rides', controller.searchRides);
rideRoute.get('/my-rides', controller.myRides);

rideRoute.post('/payment/:id', controller.payment);
rideRoute.post('/paymentSuccess/:id', controller.paymentSuccess);
rideRoute.put('/cancelRide/:id', controller.cancelRide);
rideRoute.put('/updateRide/:id', controller.updateRide);
rideRoute.post('/cancelBooking/:id', controller.cancelBooking);

export default rideRoute;
