const express = require('express');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const homeBoard = require('../services/homeBoardService');

const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (homeBoard.enabled()) return next();
  return res.status(404).json({ error: 'Not found', code: 'HOME_BOARD_OFF', message: 'The start page is switched off on this server (HOME_BOARD=0).' });
});

// Public link: only apps the administrator marked for it, without sign-in.
router.get('/link/:key', async (req, res, next) => {
  try {
    const board = await homeBoard.boardForKey(req.params.key);
    if (!board) return res.status(404).json({ error: 'Not found', code: 'HOME_BOARD_LINK', message: 'This dashboard link is not shared (any more).' });
    return res.json({ board });
  } catch (error) { return next(error); }
});

router.get('/', authMiddleware, async (req, res, next) => {
  try { res.json({ board: await homeBoard.boardForUser(req.user) }); } catch (error) { next(error); }
});

router.get('/admin', adminMiddleware, async (req, res, next) => {
  try { res.json(await homeBoard.adminState()); } catch (error) { next(error); }
});

router.put('/admin', adminMiddleware, async (req, res, next) => {
  try {
    const state = await homeBoard.save(req.body?.config || {});
    await logAudit(req, 'home-board.update', 'home-board', JSON.stringify({ mode: state.personal ? 'me' : state.config.shareMode, public: state.config.public }));
    res.json({ ...state, message: 'Dashboard saved' });
  } catch (error) { next(error); }
});

router.post('/admin/share-token', adminMiddleware, async (req, res, next) => {
  try {
    const shareToken = await homeBoard.renewShareToken();
    await logAudit(req, 'home-board.share-link', 'home-board', '');
    res.json({ shareToken, message: 'New share link created' });
  } catch (error) { next(error); }
});

router.post('/admin/preview', adminMiddleware, async (req, res, next) => {
  try { res.json({ board: await homeBoard.preview(req.body?.config || {}, req.body?.as, req.user) }); } catch (error) { next(error); }
});

module.exports = router;
