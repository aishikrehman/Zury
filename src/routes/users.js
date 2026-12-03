const express = require('express');
const userController = require('../controllers/userController');

const router = express.Router();

router.get('/users/:username', userController.showProfile);
// "/user/Name" (singular) is an easy slip: send it to the profile instead of a 404.
router.get('/user/:username', (req, res, next) => {
  if (req.params.username === 'settings') return next();
  res.redirect(301, `/users/${encodeURIComponent(req.params.username)}`);
});

module.exports = router;
