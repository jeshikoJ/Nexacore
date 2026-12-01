const express = require('express');
const jobs = require('../lib/jobs');
const router = express.Router();

router.get('/', (req, res) => res.json({ jobs: jobs.list() }));
router.get('/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).json({ error: 'Job not found' });
  res.json(j);
});

module.exports = router;
