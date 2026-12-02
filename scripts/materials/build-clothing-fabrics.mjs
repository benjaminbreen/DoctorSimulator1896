// Keep garment construction in its atlas; repeat fine cloth independently.
import {mkdir, writeFile, copyFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {createIO} from '../lib/glb-pipeline.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const source=path.join(root,'assets/source/clothing-fabrics-2026-11-03');
const out=path.join(root,'game/public/textures/clothing');
const lab=path.join(root,'character-lab/public/textures/clothing');
await mkdir(out,{recursive:true});await mkdir(lab,{recursive:true});
const n=1024,tau=Math.PI*2,manifest={fabrics:{},atlases:{}};
async function save(file,data,options={}){
  const image=sharp(data,options);
  await image.webp({quality:94,lossless:!file.includes('albedo')&&!file.startsWith('atlas-'),effort:6}).toFile(path.join(out,file));
  await copyFile(path.join(out,file),path.join(lab,file));
}
for(const kind of ['wool','herringbone','silk']){
  const tile=await sharp(path.join(source,kind+'-source.png')).resize(n/2,n/2).grayscale().toBuffer();
  const pieces=await Promise.all([sharp(tile).toBuffer(),sharp(tile).flop().toBuffer(),sharp(tile).flip().toBuffer(),sharp(tile).flip().flop().toBuffer()]);
  const {data:pixels}=await sharp({create:{width:n,height:n,channels:3,background:'white'}})
    .composite(pieces.map((input,i)=>({input,left:i%2*n/2,top:Math.floor(i/2)*n/2}))).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const mean=pixels.reduce((a,b)=>a+b,0)/pixels.length;
  // A neutral mean keeps the original garment colour when changing fabric.
  for(let i=0;i<pixels.length;i++)pixels[i]=Math.max(180,Math.min(255,238+(pixels[i]-mean)*(kind==='herringbone'?.62:.42)));
  await save(kind+'-albedo.webp',pixels,{raw:{width:n,height:n,channels:3}});
  const height=new Float32Array(n*n),normal=Buffer.alloc(n*n*3),roughness=Buffer.alloc(n*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x/n,v=y/n,dir=Math.floor(u*16)%2?-1:1;
    const grain=Math.sin(tau*(u*173+v*127))*.08;
    height[y*n+x]=kind==='silk'?Math.cos(tau*v*192)*.30+grain*.25
      :kind==='herringbone'?Math.cos(tau*(u*128+dir*v*64))*.55+Math.cos(tau*v*128)*.18+grain
      :Math.cos(tau*(u+v)*128)*.34+Math.cos(tau*(u-v)*96)*.10+grain;
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x,dx=(height[y*n+(x+1)%n]-height[y*n+(x+n-1)%n])*.65;
    const dy=(height[((y+1)%n)*n+x]-height[((y+n-1)%n)*n+x])*.65;
    const length=Math.hypot(dx,dy,1);
    normal[i*3]=Math.round((-dx/length*.5+.5)*255);normal[i*3+1]=Math.round((dy/length*.5+.5)*255);normal[i*3+2]=Math.round((1/length*.5+.5)*255);
    roughness[i]=Math.round((.96+height[i]*.025)*255);
  }
  await save(kind+'-normal.webp',normal,{raw:{width:n,height:n,channels:3}});
  await save(kind+'-roughness.webp',roughness,{raw:{width:n,height:n,channels:1}});
  manifest.fabrics[kind]={size:n,tileMetres:.08};
}

// Tripo packs coat, shirt, skin and hair into one atlas, island against island.
// Keep only the texels the fabric triangles cover and fill the rest from them,
// so neither the blur below nor the painted style's mip bias (hopperShading.js)
// pulls shirt or skin colour into the cloth as pale streaks along its edges.
function fabricOnly(pixels,width,height,triangles){
  const mask=new Uint8Array(width*height);
  const mark=(x,y)=>{if(x>=0&&y>=0&&x<width&&y<height)mask[y*width+x]=1;};
  for(const t of triangles){
    const p=t.map(([u,v])=>[u*width-.5,v*height-.5]);
    const area=(p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[2][0]-p[0][0])*(p[1][1]-p[0][1]);
    // Slivers narrower than a texel still keep the texels under their corners.
    for(const [x,y] of p)mark(Math.round(x),Math.round(y));
    if(Math.abs(area)<1e-9)continue;
    const x0=Math.max(0,Math.floor(Math.min(p[0][0],p[1][0],p[2][0]))),x1=Math.min(width-1,Math.ceil(Math.max(p[0][0],p[1][0],p[2][0])));
    const y0=Math.max(0,Math.floor(Math.min(p[0][1],p[1][1],p[2][1]))),y1=Math.min(height-1,Math.ceil(Math.max(p[0][1],p[1][1],p[2][1])));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      let inside=true;
      for(let i=0;i<3&&inside;i++){
        const [ax,ay]=p[i],[bx,by]=p[(i+1)%3];
        inside=((bx-ax)*(y-ay)-(by-ay)*(x-ax))*Math.sign(area)>=-1e-6;
      }
      if(inside)mask[y*width+x]=1;
    }
  }
  // Push-pull: average the covered texels down a pyramid, then fill each
  // uncovered texel from the coarsest level that has fabric nearby.
  const levels=[];let w=width,h=height,sum=new Float32Array(w*h*3),weight=new Float32Array(w*h);
  for(let i=0;i<w*h;i++)if(mask[i]){weight[i]=1;for(let c=0;c<3;c++)sum[i*3+c]=pixels[i*3+c];}
  levels.push({w,h,sum,weight});
  while(w>1||h>1){
    const nw=Math.ceil(w/2),nh=Math.ceil(h/2),ns=new Float32Array(nw*nh*3),nwt=new Float32Array(nw*nh);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=y*w+x,j=(y>>1)*nw+(x>>1);nwt[j]+=weight[i];
      for(let c=0;c<3;c++)ns[j*3+c]+=sum[i*3+c];
    }
    w=nw;h=nh;sum=ns;weight=nwt;levels.push({w,h,sum,weight});
  }
  for(let l=levels.length-2;l>=0;l--){
    const level=levels[l],parent=levels[l+1];
    for(let y=0;y<level.h;y++)for(let x=0;x<level.w;x++){
      const i=y*level.w+x,j=(y>>1)*parent.w+(x>>1);
      if(level.weight[i]>0){for(let c=0;c<3;c++)level.sum[i*3+c]/=level.weight[i];level.weight[i]=1;}
      else for(let c=0;c<3;c++)level.sum[i*3+c]=parent.sum[j*3+c]/(parent.weight[j]||1);
    }
  }
  const filled=levels[0].sum;let covered=0;
  for(let i=0;i<width*height;i++){if(mask[i]){covered++;continue;}for(let c=0;c<3;c++)pixels[i*3+c]=Math.round(filled[i*3+c]);}
  return covered/(width*height);
}

const io=await createIO(),atlases=new Map();
const modelDir=path.join(root,'game/public/models/characters');
for(const file of (await readdir(modelDir)).filter(f=>f.endsWith('.glb')&&!f.includes('mobile'))){
  const document=await io.read(path.join(modelDir,file));
  for(const material of document.getRoot().listMaterials()){
    if(!['Patient_MaleFabric','Patient_DressFabric','Patient_SeatedDressFabric'].includes(material.getName()))continue;
    const texture=material.getBaseColorTexture();if(!texture)continue;
    const name=texture.getName(),set=material.getBaseColorTextureInfo().getTexCoord();
    if(!atlases.has(name))atlases.set(name,{image:texture.getImage(),triangles:[]});
    // Several GLBs share one donor atlas; their fabric UVs are combined.
    for(const mesh of document.getRoot().listMeshes())for(const primitive of mesh.listPrimitives()){
      if(primitive.getMaterial()!==material)continue;
      const uv=primitive.getAttribute('TEXCOORD_'+set),index=primitive.getIndices();
      const count=index?index.getCount():uv.getCount(),at=i=>uv.getElement(index?index.getScalar(i):i,[]);
      for(let i=0;i+2<count;i+=3)atlases.get(name).triangles.push([at(i),at(i+1),at(i+2)]);
    }
  }
}
for(const [name,{image,triangles}]of atlases){
  const filename='atlas-'+name.replace(/[^a-zA-Z0-9_-]/g,'-')+'.webp';
  const {data,info}=await sharp(image).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const covered=fabricOnly(data,info.width,info.height,triangles);
  // Remove the donor's coarse painted grain, retaining broader folds and trim.
  const clean=await sharp(data,{raw:{width:info.width,height:info.height,channels:3}}).blur(2.4).png().toBuffer();
  await save(filename,clean);
  manifest.atlases[name]='/textures/clothing/'+filename;
  console.log(`${name}: fabric covers ${(covered*100).toFixed(0)}% of the atlas`);
}
await writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await copyFile(path.join(out,'manifest.json'),path.join(lab,'manifest.json'));
await writeFile(path.join(root,'shared/characters/clothingAtlases.js'),
  '// Generated by scripts/materials/build-clothing-fabrics.mjs.\nexport const CLOTHING_ATLASES = '+JSON.stringify(manifest.atlases,null,2)+';\n');
console.log(`CLOTHING_FABRICS_OK 3 fabrics, ${atlases.size} garment atlases`);
