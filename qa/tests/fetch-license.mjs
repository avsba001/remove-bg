async function get(url) { for (let i=0;i<4;i++){ try { const r=await fetch(url,{signal:AbortSignal.timeout(30000)}); if(!r.ok) throw new Error('HTTP '+r.status); return await r.text(); } catch(e) { console.log('retry', i, e.message); await new Promise(r=>setTimeout(r,1000)); } } throw new Error('failed'); }
console.log('=== model README ===');
try { const t = await get('https://hf-mirror.com/shozebDev/birefnet-lite-512-onnx/raw/main/README.md'); console.log(t.slice(0, 5000)); } catch(e) { console.log('ERR', e.message); }
console.log('=== upstream LICENSE ===');
try { const t = await get('https://raw.githubusercontent.com/ZhengPeng7/BiRefNet/main/LICENSE'); console.log(t.slice(0, 2500)); } catch(e) { console.log('ERR', e.message); }