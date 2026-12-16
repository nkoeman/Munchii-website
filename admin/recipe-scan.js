// Recipe scans have their own preparation path; dish-photo compression is never used.
function canvas(width,height){const c=document.createElement('canvas');c.width=width;c.height=height;return c;}
export async function readScan(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('Choose a JPEG, PNG or WebP recipe scan up to 20 MB.');
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width*bitmap.height>40000000)throw Error('Recipe scan exceeds 40 megapixels.');
    const scale=Math.min(1,6000/Math.max(bitmap.width,bitmap.height));
    const original=canvas(Math.round(bitmap.width*scale),Math.round(bitmap.height*scale));
    const ctx=original.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,original.width,original.height);ctx.drawImage(bitmap,0,0,original.width,original.height);
    return {original,canvas:original,result:null,name:file.name};
  }finally{bitmap.close();}
}
export function rotateScan(scan){
  const next=canvas(scan.canvas.height,scan.canvas.width),ctx=next.getContext('2d');
  ctx.translate(next.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(scan.canvas,0,0);
  scan.canvas=next;scan.result=null;
}
export function cropScan(scan,{top,right,bottom,left}){
  const edges=[top,right,bottom,left];
  if(edges.some(n=>!Number.isFinite(n)||n<0||n>90)||left+right>=95||top+bottom>=95)throw Error('Crop margins must leave at least 5% of the image.');
  const source=scan.canvas,x=Math.round(source.width*left/100),y=Math.round(source.height*top/100);
  const w=Math.round(source.width*(1-(left+right)/100)),h=Math.round(source.height*(1-(top+bottom)/100));
  if(w<50||h<50)throw Error('This crop is too small to read.');
  const next=canvas(w,h);next.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);scan.canvas=next;scan.result=null;
}
export function encodeScan(scan){
  // Lossless for screenshots/text; high-quality JPEG for larger photographic scans.
  let url=scan.canvas.toDataURL('image/png');
  if(url.length>7_000_000)url=scan.canvas.toDataURL('image/jpeg',.95);
  if(url.length>7_000_000)throw Error('The scan is too large to send at full quality. Crop around the recipe or upload one page at a time.');
  return url.split(',')[1];
}
export function drawScan(scan,target,margins){
  const source=scan.canvas,scale=target.classList.contains('enlarged')?1:Math.min(1,1400/source.width);
  target.width=Math.round(source.width*scale);target.height=Math.round(source.height*scale);
  const ctx=target.getContext('2d');ctx.drawImage(source,0,0,target.width,target.height);
  if(margins){
    const {top,right,bottom,left}=margins;
    ctx.fillStyle='rgba(0,0,0,.35)';
    ctx.fillRect(0,0,target.width,target.height*top/100);
    ctx.fillRect(0,target.height*(1-bottom/100),target.width,target.height*bottom/100);
    ctx.fillRect(0,target.height*top/100,target.width*left/100,target.height*(1-(top+bottom)/100));
    ctx.fillRect(target.width*(1-right/100),target.height*top/100,target.width*right/100,target.height*(1-(top+bottom)/100));
  }else for(const word of scan.result?.uncertainWords??[]){
    if(!word.box)continue;
    const b=word.box;ctx.fillStyle='rgba(255,190,0,.25)';ctx.strokeStyle='#ac6400';ctx.lineWidth=2;
    ctx.fillRect(b.x*target.width,b.y*target.height,b.width*target.width,b.height*target.height);
    ctx.strokeRect(b.x*target.width,b.y*target.height,b.width*target.width,b.height*target.height);
  }
}
