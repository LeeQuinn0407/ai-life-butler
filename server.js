const express = require('express');
const app = express();
const PORT = process.env.PORT || 8080;
app.get('/', (req, res) => res.send('Hello from AI Life Butler!'));
app.get('/api/health', (req, res) => res.json({status:'ok'}));
app.listen(PORT, '0.0.0.0', () => console.log('OK on', PORT));
