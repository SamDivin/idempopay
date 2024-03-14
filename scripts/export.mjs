import fs from 'node:fs';fs.rmSync('web-export',{recursive:true,force:true});fs.renameSync('out','web-export');console.log('Static Next.js export ready in web-export/');
