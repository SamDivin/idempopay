import pg from 'pg';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
const raw=process.env.ADMIN_DATABASE_URL;if(!raw)throw Error('Set ADMIN_DATABASE_URL for an isolated local test server with CREATE/DROP DATABASE privileges.');
const admin=new pg.Pool({connectionString:raw,max:1});const name='test_'+crypto.randomBytes(8).toString('hex');const url=new URL(raw);url.pathname='/'+name;
let code=1;try{await admin.query('CREATE DATABASE '+name);const result=spawnSync('npm',['test'],{stdio:'inherit',env:{...process.env,DATABASE_URL:url.toString()}});code=result.status??1;}finally{await admin.query('DROP DATABASE IF EXISTS '+name+' WITH (FORCE)');await admin.end();}process.exitCode=code;
