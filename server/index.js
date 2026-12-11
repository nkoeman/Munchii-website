import {loadEnvironments} from './firebase.js';
import {createApp} from './app.js';
const origins = new Set((process.env.ADMIN_ORIGINS || 'http://localhost:8080').split(',').map(s=>s.trim()));
createApp(loadEnvironments(),origins).listen(3000,'0.0.0.0',()=>console.log('Admin API listening on 3000'));
