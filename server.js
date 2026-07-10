const express = require('express');
const app = express();
app.get('/', (req, res) => res.send('Hello from AI Life Butler!'));
app.get('/api/health', (req, res) => res.json({status:'ok'}));
app.listen(8080, '0.0.0.0', () => console.log('OK on 8080'));
