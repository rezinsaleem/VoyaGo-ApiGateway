import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { v4 as uuidv4 } from 'uuid'; 
import path from 'path'; 
import { requireEnv } from '../config/env';
import { logger } from '../observability/logger';

let s3: S3Client | undefined;

/** Created on first use so the gateway can boot without AWS credentials. */
function getS3(): S3Client {
  if (!s3) {
    s3 = new S3Client({
      region: requireEnv('AWS_S3_REGION', 'File upload'),
      credentials: {
        accessKeyId: requireEnv('AWS_ACCESS_KEY_ID', 'File upload'),
        secretAccessKey: requireEnv('AWS_SECRET_ACCESS_KEY', 'File upload'),
      },
    });
  }
  return s3;
}

async function uploadToS3(file: Express.Multer.File) {
  const uniqueID = uuidv4(); 
  const fileExtension = path.extname(file.originalname); 
  const filename = `${uniqueID}${fileExtension}`;

  const params = {
    Bucket: requireEnv('AWS_S3_BUCKET', 'File upload'),
    Key: filename, 
    Body: file.buffer,
    ContentType: file.mimetype,
  };

  const command = new PutObjectCommand(params);


  try {
    await getS3().send(command);
    return params.Key;
  } catch (error) {
    logger.error("Error uploading file to S3:", error);
    throw new Error((error as Error).message, { cause: error });
  }
}

export default uploadToS3;