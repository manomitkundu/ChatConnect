import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, default: '', maxlength: 2000 },
    fileUrl: { type: String, default: '' },
    fileName: { type: String, default: '' },
    fileType: { type: String, default: '' },
    fileSize: { type: Number, default: 0 },
    filePublicId: { type: String, default: '' },
    // Non-image files live here as base64: this Cloudinary account denies
    // `raw` delivery (401 deny/ACL), so raw URLs could never be served.
    // Images keep Cloudinary CDN URLs; base64 stays under the 16MB doc cap
    // because uploads are capped at 10MB (~13.4MB encoded).
    fileData: { type: String, default: '' },
    read: { type: Boolean, default: false },
    deletedFor: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    deletedForAll: { type: Boolean, default: false },
    editedAt: { type: Date },
  },
  { timestamps: true }
);

messageSchema.index({ sender: 1, receiver: 1, createdAt: 1 });

const Message = mongoose.models.Message || mongoose.model('Message', messageSchema);

export default Message;
