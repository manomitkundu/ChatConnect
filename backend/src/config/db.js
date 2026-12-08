
import mongoose from 'mongoose';
import dns from 'node:dns';

let connectionPromise = null;

const connectDB = async () => {
  // Return immediately only when MongoDB is genuinely connected.
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // Reuse an ongoing connection attempt.
  if (connectionPromise) {
    return connectionPromise;
  }

  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!uri) {
    throw new Error(
      'MONGO_URI / MONGODB_URI is not defined in environment variables'
    );
  }

  const pending = (async () => {
    try {
      await mongoose.connect(uri, {
        dbName: 'chatconnect',
      });
    } catch (err) {
      if (
        err.message?.includes('querySrv') ||
        err.code === 'ECONNREFUSED'
      ) {
        console.warn(
          'MongoDB DNS failed. Retrying with public DNS...'
        );

        dns.setServers(['8.8.8.8', '1.1.1.1']);

        await mongoose.connect(uri, {
          dbName: 'chatconnect',
        });
      } else {
        throw err;
      }
    }

    console.log('MongoDB Atlas connected');

    return mongoose.connection;
  })();

  connectionPromise = pending;

  try {
    return await pending;
  } finally {
    if (connectionPromise === pending) {
      connectionPromise = null;
    }
  }
};

export default connectDB;
