import 'dotenv/config';
import session from 'express-session';
import MongoStore from 'connect-mongo';

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'dev-chatconnect-secret-key-12345',
  resave: false,
  saveUninitialized: false,
  proxy: true,
  store: MongoStore.create({
    mongoUrl: process.env.MONGO_URI || process.env.MONGODB_URI,
    dbName: 'chatconnect',
    collectionName: 'sessions',
  }),
  cookie: {
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  },
});

export default sessionMiddleware;
