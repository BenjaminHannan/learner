const {chromium}=require('playwright');(async()=>{
const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1280,height:720},recordVideo:{dir:process.argv[3],size:{width:1280,height:720}}});
const p=await ctx.newPage();await p.goto('file://'+process.argv[2]);
await p.waitForFunction('window.DONE===1',null,{timeout:300000,polling:500});await p.waitForTimeout(2500);
await ctx.close();await b.close();})();
