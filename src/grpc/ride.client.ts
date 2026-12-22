import { env } from '../config/env';
import { createClient } from './loader';

export const RideService = createClient('ride.proto', 'ride', 'Ride', env.RIDE_SERVICE_ADDR);
