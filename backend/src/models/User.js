import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9_]{3,30}$/, 'Invalid username'],
    },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Optional: Google sign-in users have no local password.
    passwordHash: { type: String, required: false, default: '' },
    // Sparse means "skip documents missing the field" — an explicit '' would
    // still be indexed and collide between password accounts. So this default
    // is deliberately undefined: password users leave the field unset,
    // leaving only real Google IDs in the unique index.
    googleId: { type: String, default: undefined, index: { unique: true, sparse: true } },
    bio: { type: String, default: '', maxlength: 120 },
    photoUrl: { type: String, default: '' },
    photoPublicId: { type: String, default: '' },
    resetTokenHash: { type: String, default: '' },
    resetExpires: { type: Date },
    deleteTokenHash: { type: String, default: '' },
    deleteExpires: { type: Date },
    lastSeenAt: { type: Date },
    showOnline: { type: Boolean, default: true },
    showLastSeen: { type: Boolean, default: true },
    readReceipts: { type: Boolean, default: true },
    // Users I blocked: they see no photo/presence of mine and get a
    // "blocked" state instead. Never exposed directly — only applied
    // server-side when shaping another user's view of me.
    blockedIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    // Users I explicitly added as contacts. Strangers (not in here) land
    // in message requests instead of straight into my chats.
    contacts: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true }
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
