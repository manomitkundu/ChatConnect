import express from 'express';
import multer from 'multer';
import User from '../models/User.js';
import { requireAuth } from '../middleware/requireAuth.js';
import * as cloudinaryModule from '../config/cloudinary.js';
import { broadcastProfileUpdate } from './users.js';

const cloudinary = cloudinaryModule.default ?? cloudinaryModule.cloudinary ?? cloudinaryModule;

const router = express.Router();

router.use(requireAuth);

function getSelfId(req) {
  return req.session?.userId ?? req.userId ?? req.user?._id ?? req.user?.id ?? null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Only image files allowed'));
  },
});

function uploadBuffer(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });
    stream.end(buffer);
  });
}

export function publicIdFromUrl(url) {
  try {
    if (!url || typeof url !== 'string' || !url.includes('cloudinary')) return null;
    const afterUpload = url.split('/upload/')[1];
    if (!afterUpload) return null;
    const withoutVersion = afterUpload.replace(/^v\d+\//, '');
    return withoutVersion.replace(/\.[a-zA-Z0-9]+$/, '');
  } catch {
    return null;
  }
}

router.post('/profile-photo', upload.single('photo'), async (req, res) => {
  try {
    const selfId = getSelfId(req);
    if (!req.file) return res.status(400).json({ error: 'photo required' });

    const user = await User.findById(selfId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const uploaded = await uploadBuffer(req.file.buffer, { folder: 'avatars' });

    const oldPublicId = user.photoPublicId ?? publicIdFromUrl(user.photoUrl);
    if (oldPublicId) {
      try {
        await cloudinary.uploader.destroy(oldPublicId);
      } catch {
        /* ignore cleanup errors */
      }
    }

    user.photoUrl = uploaded.secure_url;
    user.photoPublicId = uploaded.public_id;
    await user.save();

    // Push the new picture to every message peer live on the shared
    // user:updated broadcast; viewers blocked in either direction are
    // excluded inside the helper, matching the fetch-side stripping.
    try {
      await broadcastProfileUpdate(selfId);
    } catch {
      /* best-effort: pollers converge anyway */
    }

    return res.json({ url: uploaded.secure_url, photoUrl: uploaded.secure_url });
  } catch (err) {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Image must be <= 1MB' });
    }
    if (err && /Only image files allowed/.test(err.message || '')) {
      return res.status(400).json({ error: 'Only image files allowed' });
    }
    if (err && /cloud_name|api_key|must supply/i.test(err.message || err.error?.message || '')) {
      console.error('Cloudinary config error:', err.message || err);
      return res.status(500).json({ error: 'Cloud storage is misconfigured. Check CLOUDINARY_* in backend/.env and restart the server.' });
    }
    return res.status(500).json({ error: 'Upload failed' });
  }
});

// DELETE /profile-photo — remove my picture completely: every surface falls
// back to initials. The previously uploaded Cloudinary copy is destroyed
// best-effort; Google-seeded pictures (no publicId) are simply cleared.
// Peers hear about it instantly via the shared user:updated broadcast.
router.delete('/profile-photo', async (req, res) => {
  try {
    const selfId = getSelfId(req);
    const user = await User.findById(selfId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.photoUrl) return res.json({ ok: true });
    const oldPublicId = user.photoPublicId ?? publicIdFromUrl(user.photoUrl);
    if (oldPublicId) {
      try {
        await cloudinary.uploader.destroy(oldPublicId);
      } catch {
        /* ignore cleanup errors */
      }
    }
    user.photoUrl = '';
    user.photoPublicId = '';
    await user.save();

    // Broadcast so every peer's picture slot flips to initials live.
    // Viewers blocked in either direction are excluded inside the helper.
    try {
      await broadcastProfileUpdate(selfId);
    } catch {
      /* best-effort: pollers converge anyway */
    }
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Could not remove photo' });
  }
});

export default router;
