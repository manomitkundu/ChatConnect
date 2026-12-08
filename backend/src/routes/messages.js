import express from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import path from 'path';
import Message from '../models/Message.js';
import User from '../models/User.js';
import { requireAuth } from '../middleware/requireAuth.js';
import * as cloudinaryModule from '../config/cloudinary.js';
import { emitToUser } from '../socket/chat.js';

const cloudinary = cloudinaryModule.default ?? cloudinaryModule.cloudinary ?? cloudinaryModule;

const router = express.Router();

router.use(requireAuth);

function getSelfId(req) {
  return req.session?.userId ?? req.userId ?? req.user?._id ?? req.user?.id ?? null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

const BLOCKED_EXTS = new Set(['.exe', '.js', '.sh', '.bat']);

function uploadBuffer(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });
    stream.end(buffer);
  });
}

router.get('/:userId', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const peerId = req.params.userId;
    if (!peerId) return res.status(400).json({ error: 'userId required' });

    const messages = await Message.find({
      $and: [
        {
          $or: [
            { sender: selfId, receiver: peerId },
            { sender: peerId, receiver: selfId },
          ],
        },
        { deletedFor: { $ne: selfId } },
      ],
    })
      .select('-fileData')
      .sort({ createdAt: 1 })
      .lean();

    return res.json(messages);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load messages' });
  }
});

router.post('/', upload.array('files', 5), async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const receiverId = req.body?.receiverId ?? req.body?.receiver ?? req.body?.userId ?? req.body?.to;
    const text = String(req.body?.text ?? req.body?.message ?? req.body?.content ?? '').trim();
    const files = req.files || [];

    if (!receiverId) return res.status(400).json({ error: 'receiverId required' });
    // Blocked by the receiver: refuse persistence so nothing is delivered.
    // (Live relay never renders for them either — the blocker's client
    // drops blocked senders, and the peer UI hides the composer.)
    try {
      const receiver = await User.findById(receiverId).select('blockedIds').lean();
      if (!receiver) {
        // Deleted or unknown account: refuse persistence so no doc can
        // reference them (which would resurrect a doomed chat row).
        return res.status(404).json({ error: 'User not found' });
      }
      if (
        receiver &&
        Array.isArray(receiver.blockedIds) &&
        receiver.blockedIds.map(String).includes(String(selfId))
      ) {
        return res.status(403).json({ error: 'You cannot message this user.' });
      }
    } catch {
      /* fail open: the send below still validates everything else */
    }
    if (!text && files.length === 0) {
      return res.status(400).json({ error: 'text or files required' });
    }

    for (const f of files) {
      const ext = path.extname(f.originalname || '').toLowerCase();
      if (BLOCKED_EXTS.has(ext)) {
        return res.status(400).json({ error: `File type ${ext} not allowed` });
      }
    }

    const created = [];

    if (text) {
      const doc = await Message.create({
        sender: selfId,
        receiver: receiverId,
        text,
        read: false,
      });
      created.push(doc);
    }

    // Upload all files concurrently: the sequential loop made a multi-file
    // send wait for (files × round-trip) before the peer got anything.
    // Ordering is untouched — results are zipped back to the original index
    // and every document below is still created in files[] order.
    const uploads = await Promise.all(
      files.map((f, i) => {
        // All binaries live on Cloudinary (MongoDB stores metadata only):
        // the public_id keeps the original extension so delivery serves the
        // right MIME instead of octet-stream + forced download. The index is
        // part of the id because parallel starts share one Date.now(), and
        // overwrite:false requires a unique public_id per upload.
        const safeBase = String(f.originalname || 'file')
          .split(/[\\/]/)
          .pop()
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(-80);
        const dotted = safeBase.includes('.') ? safeBase : `${safeBase}.bin`;
        return uploadBuffer(f.buffer, {
          resource_type: 'auto',
          folder: 'chatconnect',
          public_id: `${Date.now()}_${i}_${dotted}`,
          unique_filename: false,
          overwrite: false,
        }).then((uploaded) => ({ f, uploaded }));
      }),
    );
    for (const { f, uploaded } of uploads) {
      const doc = await Message.create({
        sender: selfId,
        receiver: receiverId,
        text: '',
        fileUrl: uploaded.secure_url,
        fileName: f.originalname,
        fileType: f.mimetype,
        fileSize: f.size,
        filePublicId: uploaded.public_id,
        read: false,
      });
      created.push(doc);
    }

    // Automatically add each other as contacts
    await Promise.all([
      User.updateOne({ _id: selfId }, { $addToSet: { contacts: receiverId } }),
      User.updateOne({ _id: receiverId }, { $addToSet: { contacts: selfId } }),
    ]).catch(() => {});

    // Deliver in realtime via socket & cross-instance bus directly from server
    for (const doc of created) {
      try {
        emitToUser(receiverId, 'message:new', {
          to: receiverId,
          contactId: selfId,
          from: selfId,
          message: doc,
        });
      } catch {
        /* best-effort */
      }
    }

    return res.status(201).json(created);
  } catch (err) {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Each file must be <= 10MB' });
    }
    if (err?.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ error: 'Max 5 files allowed' });
    }
    return res.status(500).json({ error: 'Failed to send message' });
  }
});

// POST /read { from } — mark peer messages as read. Honors the READER's
// readReceipts setting: readers who opted out never mark, so senders
// never see ticks flip for them.
router.post('/read', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const peerId = req.body?.from ?? req.body?.senderId ?? req.body?.userId;
    if (!peerId) return res.status(400).json({ error: 'from required' });
    const me = await User.findById(selfId).select('readReceipts').lean();
    if (me && me.readReceipts === false) {
      return res.json({ ok: true, skipped: true });
    }
    await Message.updateMany(
      { sender: peerId, receiver: selfId, read: false },
      { $set: { read: true } },
    );
    // Notify the original sender in real-time so their ticks flip to blue
    // without requiring a reload. This is the authoritative read-receipt path.
    try {
      emitToUser(peerId, 'message:read', { by: selfId, from: selfId });
    } catch {
      /* best-effort */
    }
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Failed to mark read' });
  }
});

// DELETE /:id { scope: 'me' | 'all' } — delete for me (any participant,
// hides only for the requester) or for everyone (sender only, both see a
// placeholder; attached Cloudinary file is removed best-effort).
router.delete('/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const scope = req.body?.scope === 'all' ? 'all' : 'me';
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const isSender = String(msg.sender) === String(selfId);
    const isReceiver = String(msg.receiver) === String(selfId);
    if (!isSender && !isReceiver) return res.status(403).json({ error: 'Not allowed' });
    if (scope === 'all') {
      if (!isSender) return res.status(403).json({ error: 'Only the sender can delete for everyone' });
      msg.deletedForAll = true;
      if (msg.filePublicId) {
        try {
          const { default: cloudinary } = await import('../config/cloudinary.js');
          const cloud = cloudinary.default ?? cloudinary;
          await cloud.uploader.destroy(msg.filePublicId);
        } catch {
          /* file cleanup best-effort */
        }
      }
      msg.fileUrl = '';
      await msg.save();
      return res.json({ ok: true, scope: 'all' });
    }
    await Message.updateOne(
      { _id: msg._id },
      { $addToSet: { deletedFor: selfId } },
    );
    return res.json({ ok: true, scope: 'me' });
  } catch {
    return res.status(500).json({ error: 'Failed to delete message' });
  }
});

// PUT /:id { text } — edit own text message within 5 minutes of sending.
// Attachments are immutable; the original timestamp is kept.
router.put('/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const msg = await Message.findById(req.params.id);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    if (String(msg.sender) !== String(selfId)) {
      return res.status(403).json({ error: 'Only the sender can edit' });
    }
    if (msg.deletedForAll) return res.status(400).json({ error: 'Message was deleted' });
    if (msg.fileUrl) return res.status(400).json({ error: 'Only text messages can be edited' });
    const ageMs = Date.now() - new Date(msg.createdAt).getTime();
    if (ageMs > 5 * 60 * 1000) {
      return res.status(400).json({ error: 'Messages can only be edited within 5 minutes' });
    }
    const text = String(req.body?.text ?? '').trim();
    if (!text) return res.status(400).json({ error: 'Text is required' });
    if (text.length > 2000) return res.status(400).json({ error: 'Text is too long' });
    msg.text = text.slice(0, 2000);
    msg.editedAt = new Date();
    await msg.save();
    return res.json({ ok: true, message: msg });
  } catch {
    return res.status(500).json({ error: 'Failed to edit message' });
  }
});

// DELETE /thread/:peerId — remove contact: hide our whole shared thread
// (me-only) without touching the peer's copy.
router.delete('/thread/:peerId', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const peerId = String(req.params.peerId ?? '');
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(404).json({ error: 'Conversation not found' });
    }
    await Message.updateMany(
      {
        $or: [
          { sender: selfId, receiver: peerId },
          { sender: peerId, receiver: selfId },
        ],
      },
      { $addToSet: { deletedFor: selfId } },
    );
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not remove conversation' });
  }
});

// GET /file/:id — proxy an attachment through the backend so browsers get
// the right MIME + inline disposition (raw Cloudinary links serve
// octet-stream + forced download, which iframes won't show).
router.get('/file/:id', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'File not found' });
    }
    const msg = await Message.findById(req.params.id).lean();
    if (!msg) return res.status(404).json({ error: 'File not found' });
    const isSender = String(msg.sender) === String(selfId);
    const isReceiver = String(msg.receiver) === String(selfId);
    if (!isSender && !isReceiver) return res.status(403).json({ error: 'Not allowed' });
    if (msg.deletedForAll) return res.status(410).json({ error: 'File was deleted' });
    if (!msg.fileUrl) return res.status(404).json({ error: 'No file attached' });
    const upstream = await fetch(msg.fileUrl);
    if (!upstream.ok) {
      return res.status(502).json({ error: 'Could not fetch file' });
    }
    const ext = String(msg.fileName || '').split('.').pop()?.toLowerCase() || '';
    const byExt =
      ext === 'pdf'
        ? 'application/pdf'
        : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'].includes(ext)
          ? `image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext}`
          : null;
    const contentType =
      msg.fileType || upstream.headers.get('content-type') || byExt || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${String(msg.fileName || 'file').replace(/["\r\n]/g, '')}"`);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  } catch {
    return res.status(500).json({ error: 'Failed to load file' });
  }
});

export default router;
