const $ = (selector) => document.querySelector(selector);
const money = (amount) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
const toast = (message) => { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => el.classList.remove('show'), 2400); };
let catalog = [], selectedCategory = 'All pieces', saved = new Set(), currentRates;
const photoAssets = {
  'lotus-ring':'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1000&q=85',
  'halo-earrings':'https://images.unsplash.com/photo-1708222169994-dec3dad478e6?auto=format&fit=crop&w=1000&q=85',
  'heritage-bangle':'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=1000&q=85',
  'meera-necklace':'https://images.unsplash.com/photo-1694062045776-f48d9b6de57e?auto=format&fit=crop&w=1000&q=85',
  'pearl-studs':'https://images.unsplash.com/photo-1708222169994-dec3dad478e6?auto=format&fit=crop&w=1000&q=85',
  'sunrise-chain':'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=1000&q=85',
  'tara-hoops':'https://images.unsplash.com/photo-1689775701503-9e31125f0183?auto=format&fit=crop&w=1000&q=85',
  'sahana-cuff':'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=1000&q=85',
  'dewdrop-pendant':'https://images.unsplash.com/photo-1694062045776-f48d9b6de57e?auto=format&fit=crop&w=1000&q=85',
  'siddhi-kada':'/static/products/siddhi-kada.jpg',
  'aria-signet':'https://images.unsplash.com/photo-1708222171064-15cbb2bb1744?auto=format&fit=crop&w=1000&q=85'
};
const overlayAssetUrls = {
  'Necklaces':'https://e7.pngegg.com/pngimages/892/834/png-clipart-necklace-pendant-jewellery-gemstone-diamond-necklace-necklace-pendant.png',
  'Earrings':'https://image.pngaaa.com/515/4513515-middle.png',
  'Rings':'https://toppng.com/uploads/preview/single-gold-ring-jewelry-11552766892iumssdq7ci.png',
  'Bracelets':'https://w7.pngwing.com/pngs/84/613/png-transparent-bracelet-solitaire-diamond-bangle-prong-setting-gold-bracelet-bracelet-diamond-gold.png'
};
let trackingStatus = 'Using manual fallback';
let faceTask = null, handTask = null, poseTask = null, cameraStream = null, cameraFrame = null, detectorPromise = null, previewObjectUrl = null, fitScale = 1, fitOffset = 0, lastSource = null, lastFaceResult = null, lastHandResult = null, lastPoseResult = null;
const landmarkEma = {face:null,hands:[],pose:null};


async function loadCatalog() {
  const response = await fetch('/api/catalog');
  const data = await response.json();
  catalog = data.products.map((product) => ({...product, photo:photoAssets[product.id]}));
  $('#filters').innerHTML = data.categories.map((category) => `<button class="filter-chip ${category === selectedCategory ? 'active' : ''}" data-category="${category}">${category}</button>`).join('');
  $('#tryProduct').innerHTML = catalog.map((p) => `<option value="${p.id}">${p.name} · ${p.category}</option>`).join('');
  updateProductOverlay();syncPreviewBadge();
  renderProducts();
}
function renderProducts() {
  const items = selectedCategory === 'All pieces' ? catalog : catalog.filter((p) => p.category === selectedCategory);
  $('#products').innerHTML = items.map((p) => `<article class="product-card"><div class="product-art"><img class="product-photo" src="${p.photo}" alt="${p.name} jewellery product photograph" loading="lazy"><span class="product-tag">${p.tag}</span><button class="heart-btn ${saved.has(p.id) ? 'saved' : ''}" data-save="${p.id}" aria-label="${saved.has(p.id) ? 'Remove from' : 'Add to'} your edit">${saved.has(p.id) ? '♥' : '♡'}</button></div><div class="product-meta"><div><h3 class="product-name">${p.name}</h3><span class="product-detail">${p.purity} gold · ${p.weight} g · ${p.category}</span></div><span class="product-price">${money(estimateProduct(p))}</span></div><div class="product-bottom"><span class="product-detail">Estimated price, incl. GST</span><button class="product-link" data-try="${p.id}">Try it on ↗</button></div></article>`).join('');
  const categoryFallbacks={
    Earrings:['halo-earrings','tara-hoops','pearl-studs'],
    Necklaces:['sunrise-chain','meera-necklace','dewdrop-pendant'],
    Rings:['lotus-ring','aria-signet'],
    Bracelets:['heritage-bangle','sahana-cuff','siddhi-kada']
  };
  $('#products').querySelectorAll('.product-photo').forEach((image)=>{
    const product=items.find((item)=>item.id===image.closest('.product-card')?.querySelector('[data-try]')?.dataset.try);if(!product)return;
    const candidates=[...new Set((categoryFallbacks[product.category]||[]).map((id)=>photoAssets[id]).filter((url)=>url&&url!==product.photo))];
    image.dataset.fallbackAttempt='0';image.dataset.finalFallback='false';
    image.addEventListener('error',()=>{
      if(image.dataset.finalFallback==='true')return;
      const attempt=Number(image.dataset.fallbackAttempt||0);
      console.error(`[Aurelia catalogue] Image failed for ${product.name}: ${image.currentSrc||image.src}`);
      if(attempt<candidates.length){image.dataset.fallbackAttempt=String(attempt+1);image.src=candidates[attempt];return;}
      image.dataset.finalFallback='true';image.src=productCardFallback(product);
    },{once:false});
  });
}
function productCardFallback(product){
  const jewelry=product.category==='Necklaces'?'<path d="M90 55 Q105 180 250 235 Q395 180 410 55"/><path d="M250 226 L225 264 L250 300 L275 264 Z" fill="url(#gold)"/>':product.category==='Rings'?'<ellipse cx="250" cy="210" rx="125" ry="68"/><path d="M220 150 L250 85 L280 150 Z" fill="url(#gold)"/>':product.category==='Bracelets'?'<ellipse cx="250" cy="190" rx="140" ry="90"/>':'<path d="M170 70 Q170 180 250 220 Q330 180 330 70 M250 215 L225 255 L250 290 L275 255 Z"/>';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="360" viewBox="0 0 500 360"><defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff0b0"/><stop offset=".35" stop-color="#bf8734"/><stop offset=".65" stop-color="#f6d77e"/><stop offset="1" stop-color="#76501d"/></linearGradient><radialGradient id="bg"><stop stop-color="#f4ecdc"/><stop offset="1" stop-color="#d8c5a5"/></radialGradient></defs><rect width="500" height="360" fill="url(#bg)"/><g fill="none" stroke="#6f4917" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity=".45" transform="translate(0 5)">${jewelry}</g><g fill="none" stroke="url(#gold)" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">${jewelry}</g><circle cx="250" cy="260" r="11" fill="#fff0bd" stroke="#a87527" stroke-width="5"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
function symbolFor(image) { return ({ring:'✿', earrings:'♢', bangle:'◯', necklace:'◡', studs:'✥', chain:'⌁'})[image] || '✦'; }
function estimateProduct(p) {
  const rate = p.purity === '24K' ? currentRates?.rate_24k ?? (11510 * 24 / 22) : p.purity === '22K' ? currentRates?.rate_22k ?? 11510 : currentRates?.rate_18k ?? 9417;
  const subtotal = p.weight * rate * (1 + p.wastage / 100) + p.weight * p.making;
  return subtotal * (1 + (currentRates?.gst ?? 3) / 100);
}
async function loadRates(refresh = false) {
  $('#refreshRates').classList.add('is-loading');
  try {
    const response = await fetch(`/api/rates/live${refresh ? '?refresh=true' : ''}`, {cache:'no-store'});
    currentRates = await response.json();
    if (!currentRates.gold_live || !currentRates.silver_live || currentRates.error) {
      console.error('[Aurelia live rates] Provider response:', {status:currentRates.status, goldError:currentRates.gold_error, silverError:currentRates.silver_error, error:currentRates.error, response:currentRates});
    }
    $('#rateDisplay').innerHTML = `${money(currentRates.rate_22k)} <small>/ g</small>`;
    $('#silverRateDisplay').innerHTML = `${money(currentRates.rate_silver)} <small>/ g</small>`;
    $('#rateUpdated').textContent = `Quote time: ${currentRates.gold_updated || currentRates.updated}`;
    $('#silverRateUpdated').textContent = `Quote time: ${currentRates.silver_updated || currentRates.updated}`;
    const shortReason = (value) => String(value || 'No provider error details returned.').slice(0, 145);
    const goldState = !currentRates.gold_live ? `Live gold quote failed: ${shortReason(currentRates.gold_error)} · fallback shown` : currentRates.status === 'stale' ? 'Gold quote is stale · check timestamp' : `${currentRates.source} · updates about every 30 sec`;
    const silverState = !currentRates.silver_live ? `Live silver quote failed: ${shortReason(currentRates.silver_error)} · fallback shown` : currentRates.status === 'stale' ? 'Silver quote is stale · check timestamp' : `${currentRates.source} · updates about every 30 sec`;
    $('#rateSource').textContent = goldState;
    $('#silverRateSource').textContent = silverState;
    $('#rateDot').classList.toggle('offline', !currentRates.gold_live || currentRates.status === 'stale');
    $('#silverRateDot').classList.toggle('offline', !currentRates.silver_live || currentRates.status === 'stale');
    $('#gstRate').textContent = `${Number(currentRates.gst ?? 3)}%`;
    renderProducts(); await calculate();
  } catch (error) {
    console.error('[Aurelia live rates] Browser-to-app fetch failed:', error);
    $('#rateSource').textContent = `Could not reach the app rate route: ${String(error.message || error).slice(0, 145)}`;
    $('#silverRateSource').textContent = `Could not reach the app rate route: ${String(error.message || error).slice(0, 145)}`;
    $('#rateDot').classList.add('offline');
    $('#silverRateDot').classList.add('offline');
  } finally { $('#refreshRates').classList.remove('is-loading'); }
}
async function calculate() {
  const payload = { weight: Number($('#weight').value), purity: $('#purity').value, wastage: Number($('#wastage').value), making_charge: Number($('#making').value || 0) };
  $('#weightValue').textContent = `${payload.weight.toFixed(1)} g`;
  try {
    const response = await fetch('/api/estimate', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
    const result = await response.json();
    $('#goldValue').textContent = money(result.gold_value); $('#wasteValue').textContent = money(result.wastage_value); $('#makingValue').textContent = money(result.making_charges); $('#gstValue').textContent = money(result.gst); $('#totalValue').textContent = money(result.total);
  } catch { $('#totalValue').textContent = 'Unavailable'; }
}
function openTryOn(productId) {
  if (productId) $('#tryProduct').value = productId;
  const product = catalog.find((item) => item.id === $('#tryProduct').value);
  $('#previewCaption').textContent = product?.name || '';
  updateProductOverlay();
  $('#modal').classList.add('open'); $('#modal').setAttribute('aria-hidden', 'false'); document.body.classList.add('menu-open');
}
function closeTryOn() { stopCamera(); $('#modal').classList.remove('open'); $('#modal').setAttribute('aria-hidden', 'true'); document.body.classList.remove('menu-open'); }
function setStatus(text, error = false) { const node = $('#trackingStatus'); node.textContent = text; node.classList.toggle('is-error', error); }
async function getLandmarkTasks() {
  if (!detectorPromise) detectorPromise = (async () => {
    setStatus('Loading private try-on models… (first use needs internet)');
    const {FilesetResolver, FaceLandmarker, HandLandmarker, PoseLandmarker} = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/+esm');
    const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm');
    const [face, hand, pose] = await Promise.all([
      FaceLandmarker.createFromOptions(vision, {baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'}, runningMode:'IMAGE', numFaces:1}),
      HandLandmarker.createFromOptions(vision, {baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'}, runningMode:'IMAGE', numHands:2}),
      PoseLandmarker.createFromOptions(vision, {baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'}, runningMode:'IMAGE', numPoses:1})
    ]);
    faceTask = face; handTask = hand; poseTask = pose; return {face, hand, pose};
  })().catch((error)=>{detectorPromise=null;throw error;});
  return detectorPromise;
}
function activeTryProduct(){return catalog.find((item)=>item.id===$('#tryProduct').value);}
function trackingMode(category){return category==='Necklaces'?'Neck/collarbone':category==='Earrings'?'Ear':category==='Rings'?'Hand/finger':'Hand/wrist';}
function syncPreviewBadge(){const product=activeTryProduct();$('#previewCaption').textContent=product?.name||'';return product;}
function fallbackSvg(product){
  const category=product?.category||'Necklaces',tone=product?.id?.includes('pearl')?'#f7f1df':product?.id?.includes('tara')?'#8b5bb4':product?.id?.includes('lotus')?'#4c9ed9':product?.id?.includes('meera')?'#d75a4a':product?.id?.includes('sunrise')?'#55cbe0':product?.id?.includes('dewdrop')?'#c8a5ef':'#d0a345';
  const shared=`<defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff4c7"/><stop offset=".16" stop-color="#b77b22"/><stop offset=".32" stop-color="#ffe9a0"/><stop offset=".52" stop-color="#8a5518"/><stop offset=".72" stop-color="#f4cf6a"/><stop offset="1" stop-color="#70410d"/></linearGradient><linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fffbe7"/><stop offset=".45" stop-color="#f7dfa0"/><stop offset="1" stop-color="#9a641d"/></linearGradient><radialGradient id="gem"><stop stop-color="#fff"/><stop offset=".22" stop-color="${tone}"/><stop offset="1" stop-color="#263044"/></radialGradient><filter id="shade" x="-40%" y="-40%" width="180%" height="190%"><feGaussianBlur in="SourceAlpha" stdDeviation="5"/><feOffset dy="5"/><feComponentTransfer><feFuncA type="linear" slope=".48"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  let art='';
  if(category==='Necklaces')art=`<g filter="url(#shade)" fill="none" stroke-linecap="round"><path d="M72 72 C91 270 171 355 250 402 C329 355 409 270 428 72" stroke="#70420f" stroke-width="19" opacity=".7"/><path d="M72 68 C91 266 171 351 250 398 C329 351 409 266 428 68" stroke="url(#gold)" stroke-width="15"/><path d="M76 70 C96 262 174 343 250 390 C326 343 404 262 424 70" stroke="url(#shine)" stroke-width="3" opacity=".9" stroke-dasharray="3 5"/>${Array.from({length:25},(_,i)=>{const t=(i+1)/26,x=250+(428-250)*(1-t)*(1-t)-(250-72)*t*t,y=68+330*(Math.sin(Math.PI*t)*.85);return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="7" ry="10" transform="rotate(${(t-.5)*40} ${x.toFixed(1)} ${y.toFixed(1)})" fill="url(#gold)" stroke="#70420f" stroke-width="1.5"/>`;}).join('')}<path d="M250 386 L230 418 L250 451 L270 418 Z" fill="url(#gold)" stroke="#71440f" stroke-width="5"/><path d="M250 400 L238 418 L250 439 L262 418 Z" fill="url(#gem)" stroke="#fff0be" stroke-width="3"/><circle cx="250" cy="385" r="8" fill="url(#shine)" stroke="#70420f" stroke-width="3"/></g>`;
  else if(category==='Rings')art=`<g filter="url(#shade)"><ellipse cx="250" cy="300" rx="145" ry="86" fill="none" stroke="#70420f" stroke-width="46"/><ellipse cx="250" cy="288" rx="145" ry="86" fill="none" stroke="url(#gold)" stroke-width="40"/><ellipse cx="250" cy="274" rx="143" ry="83" fill="none" stroke="url(#shine)" stroke-width="7"/><path d="M198 200 L225 118 L250 97 L275 118 L302 200" fill="url(#gold)" stroke="#70420f" stroke-width="8"/><path d="M250 95 L218 132 L250 174 L282 132 Z" fill="url(#gem)" stroke="url(#shine)" stroke-width="8"/><path d="M250 107 L250 161 M225 132 H275" stroke="#fffbe1" stroke-width="4" opacity=".85"/></g>`;
  else if(category==='Bracelets')art=`<g filter="url(#shade)" transform="rotate(-20 250 250)"><ellipse cx="250" cy="250" rx="154" ry="107" fill="none" stroke="#70420f" stroke-width="42"/><ellipse cx="250" cy="238" rx="154" ry="107" fill="none" stroke="url(#gold)" stroke-width="36"/><ellipse cx="250" cy="225" rx="150" ry="103" fill="none" stroke="url(#shine)" stroke-width="6"/><path d="M250 126 L232 153 L250 177 L268 153 Z" fill="url(#gem)" stroke="url(#gold)" stroke-width="8"/></g>`;
  else art=`<g filter="url(#shade)">${[155,345].map((x)=>`<circle cx="${x}" cy="92" r="18" fill="url(#shine)" stroke="#71440f" stroke-width="6"/><path d="M${x} 109 C${x-34} 142 ${x-27} 187 ${x} 207 C${x+27} 187 ${x+34} 142 ${x} 109Z" fill="none" stroke="url(#gold)" stroke-width="10"/><path d="M${x} 197 L${x-27} 239 L${x} 284 L${x+27} 239Z" fill="url(#gem)" stroke="url(#shine)" stroke-width="7"/><path d="M${x} 210 L${x} 270 M${x-17} 239 H${x+17}" stroke="#fffbe1" stroke-width="3" opacity=".85"/>`).join('')}</g>`;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500">${shared}${art}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
function emaPointSet(points,previous){
  if(!points)return points;
  return points.map((point,index)=>{const old=previous?.[index];if(!old)return {...point};const next={...point};for(const key of ['x','y','z'])if(Number.isFinite(point[key])&&Number.isFinite(old[key]))next[key]=old[key]*.68+point[key]*.32;return next;});
}
function smoothTryOn(source,faceResult,handResult,poseResult){
  const faces=faceResult?.faceLandmarks?.map((points,index)=>emaPointSet(points,index===0?landmarkEma.face:null));
  if(faces?.[0])landmarkEma.face=faces[0];
  const hands=handResult?.landmarks?.map((points,index)=>emaPointSet(points,landmarkEma.hands[index]));
  if(hands)landmarkEma.hands=hands;
  const poses=poseResult?.landmarks?.map((points,index)=>emaPointSet(points,index===0?landmarkEma.pose:null));
  if(poses?.[0])landmarkEma.pose=poses[0];
  renderTryOn(source,faceResult?{...faceResult,faceLandmarks:faces}:faceResult,handResult?{...handResult,landmarks:hands}:handResult,poseResult?{...poseResult,landmarks:poses}:poseResult);
}
function resetLandmarkSmoothing(){landmarkEma.face=null;landmarkEma.hands=[];landmarkEma.pose=null;}
async function analyzeSource(source) {
  renderTryOn(source,null,null,null);setStatus(activeTryProduct()?.category==='Necklaces'?'Showing centered necklace preview while face tracking loads…':'Loading landmarks for the selected jewellery…');
  try { const tasks=await getLandmarkTasks();const [face,hand,pose]=await Promise.all([Promise.resolve(tasks.face.detect(source)),Promise.resolve(tasks.hand.detect(source)),Promise.resolve(tasks.pose.detect(source))]);smoothTryOn(source,face,hand,pose);const product=activeTryProduct(),found=['Rings','Bracelets'].includes(product?.category)?hand.landmarks?.length:face.faceLandmarks?.length;setStatus(tryonState.status==='failed'?'The product image could not be loaded.':found?`${trackingMode(product?.category)} tracked on your device.`:`No ${trackingMode(product?.category).toLowerCase()} found — choose a clearer photo.`,!found||tryonState.status==='failed'); }
  catch(error) { console.error(error);setStatus('Landmark model could not load. Check internet access, then try again.',true); }
}
function stopCamera() { if(cameraFrame) cancelAnimationFrame(cameraFrame);cameraFrame=null;if(cameraStream){cameraStream.getTracks().forEach((track)=>track.stop());cameraStream=null;}$('#cameraVideo').srcObject=null; }
async function startCamera() {
  resetPreview();
  if(!navigator.mediaDevices?.getUserMedia){setStatus('Camera access needs localhost or HTTPS in a supported browser.',true);return;}
  try {
    getLandmarkTasks().catch((error)=>{console.error('[Aurelia try-on] Face/hand/pose model initialization failed; centered photo overlay remains available.',error);if(cameraStream)setStatus('Face tracking is unavailable. Centered necklace preview and sliders remain active.',true);});
    cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});
    const video=$('#cameraVideo');video.srcObject=cameraStream;video.hidden=false;await video.play();$('#previewWrap').classList.add('is-live');$('#tryCanvas').hidden=false;$('.preview-placeholder').hidden=true;setStatus('Camera active. Centered necklace preview is ready while tracking initializes.');
    let last=0;const loop=(now)=>{if(!cameraStream)return;if(now-last>100&&video.readyState>=2){last=now;try{if(faceTask&&handTask&&poseTask)smoothTryOn(video,faceTask.detect(video),handTask.detect(video),poseTask.detect(video));else renderTryOn(video,null,null,null);video.hidden=false;$('#tryCanvas').hidden=false;}catch(error){console.error('[Aurelia try-on] Live landmark detection failed; keeping centered preview.',error);renderTryOn(video,null,null,null);video.hidden=false;$('#tryCanvas').hidden=false;}}cameraFrame=requestAnimationFrame(loop);};cameraFrame=requestAnimationFrame(loop);
  } catch(error) { console.error(error);stopCamera();setStatus(error.name==='NotAllowedError'?'Camera permission was blocked. Allow it in your browser, or upload a photo.':'Camera could not start. Upload a photo instead.',true); }
}
function refreshLivePlacement(){const video=$('#cameraVideo');if(!cameraStream||video.readyState<2)return;try{if(faceTask&&handTask&&poseTask)smoothTryOn(video,faceTask.detect(video),handTask.detect(video),poseTask.detect(video));else renderTryOn(video,null,null,null);}catch(error){console.error('[Aurelia try-on] Could not update live placement; drawing center fallback.',error);renderTryOn(video,null,null,null);}}
function resetPreview() { stopCamera();resetLandmarkSmoothing();$('#photoInput').value='';if(previewObjectUrl){URL.revokeObjectURL(previewObjectUrl);previewObjectUrl=null;}$('#previewWrap').classList.remove('is-live');$('#tryCanvas').hidden=true;$('#tryCanvas').getContext('2d').clearRect(0,0,$('#tryCanvas').width,$('#tryCanvas').height);$('#cameraVideo').hidden=true;$('#previewCaption').hidden=true;$('.preview-placeholder').hidden=false;$('#clearPhoto').hidden=true;$('#captureLook').hidden=true;$('#downloadLook').hidden=true;setStatus('Your photo stays on this device.'); }

$('#filters').addEventListener('click', (event) => { const chip = event.target.closest('[data-category]'); if (!chip) return; selectedCategory = chip.dataset.category; loadCatalog(); });
$('#products').addEventListener('click', (event) => {
  const save = event.target.closest('[data-save]'); if (save) { const id = save.dataset.save; saved.has(id) ? saved.delete(id) : saved.add(id); $('#bagCount').textContent = saved.size; renderProducts(); return; }
  const tryButton = event.target.closest('[data-try]'); if (tryButton) openTryOn(tryButton.dataset.try);
});
$('#startTry').addEventListener('click', () => openTryOn());
$('#modal').addEventListener('click', (event) => { if (event.target.hasAttribute('data-close')) closeTryOn(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeTryOn(); });
$('#photoInput').addEventListener('change', (event) => {
  const file = event.target.files?.[0]; if (!file) return;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) { toast('Choose a JPG, PNG, or WebP image up to 8 MB.'); resetPreview(); return; }
  stopCamera();resetLandmarkSmoothing(); if(previewObjectUrl)URL.revokeObjectURL(previewObjectUrl);previewObjectUrl=URL.createObjectURL(file);
  const image=new Image();image.onload=()=>{ $('#previewCaption').textContent=$('#tryProduct').selectedOptions[0].textContent;analyzeSource(image);};image.onerror=()=>setStatus('Could not read that photo. Try another image.',true);image.src=previewObjectUrl;
});
$('#cameraButton').addEventListener('click', startCamera);
$('#uploadBox').addEventListener('dragover',(event)=>{event.preventDefault();event.currentTarget.classList.add('is-dragging');});
$('#uploadBox').addEventListener('dragleave',(event)=>event.currentTarget.classList.remove('is-dragging'));
$('#uploadBox').addEventListener('drop',(event)=>{event.preventDefault();event.currentTarget.classList.remove('is-dragging');const file=event.dataTransfer.files?.[0];if(file){const transfer=new DataTransfer();transfer.items.add(file);$('#photoInput').files=transfer.files;$('#photoInput').dispatchEvent(new Event('change',{bubbles:true}));}});
$('#tryProduct').addEventListener('change', () => {
  const product=syncPreviewBadge();updateProductOverlay();setStatus(`${trackingMode(product?.category)} tracking selected.`);
  const source=$('#cameraVideo');if(cameraStream&&source.readyState>=2)refreshLivePlacement();
  else if(previewObjectUrl){const image=new Image();image.onload=()=>analyzeSource(image);image.src=previewObjectUrl;}
});
$('#clearPhoto').addEventListener('click', resetPreview);
$('#fitSize').addEventListener('input',redrawTryOn);
$('#fitHeight').addEventListener('input',redrawTryOn);
$('#captureLook').addEventListener('click',()=>{if(!cameraStream)return;stopCamera();$('#captureLook').hidden=true;setStatus('Photo captured. Choose Download Look to save it.');});
$('#downloadLook').addEventListener('click',()=>{const canvas=$('#tryCanvas');if(!canvas.width||!canvas.height){toast('Upload a photo or start the camera first.');return;}try{saveTryOn();}catch(error){console.error('[Aurelia try-on] Could not export preview:',error);toast('Could not save this preview.');}});
$('#weight').addEventListener('input', calculate); $('#purity').addEventListener('change', calculate); $('#wastage').addEventListener('change', calculate); $('#making').addEventListener('input', calculate);
$('#rateEditToggle').addEventListener('click', () => {
  const form = $('#rateEditor'); form.hidden = !form.hidden;
  if (!form.hidden && currentRates) { form.elements.rate_22k.value = currentRates.rate_22k; form.elements.rate_18k.value = currentRates.rate_18k; form.elements.gst.value = currentRates.gst; }
});
$('#refreshRates').addEventListener('click', () => loadRates(true));
$('#rateEditor').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    const response = await fetch('/api/rates', {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rate_22k:Number(form.get('rate_22k')),rate_18k:Number(form.get('rate_18k')),gst:Number(form.get('gst'))})});
    if (!response.ok) throw new Error('Rates were not saved.');
    currentRates = await response.json(); $('#rateDisplay').innerHTML = `${money(currentRates.rate_22k)} <small>/ g</small>`; $('#rateUpdated').textContent = `Updated ${currentRates.updated}`; $('#rateSource').textContent = 'Manual gold rate · replaces automatically on next live refresh'; $('#rateDot').classList.add('offline'); $('#gstRate').textContent = `${Number(currentRates.gst ?? 3)}%`; renderProducts(); calculate(); $('#rateEditor').hidden = true; toast('Manual gold rate saved.');
  } catch { toast('Could not save rates. Please try again.'); }
});
$('#menuBtn').addEventListener('click', () => { $('nav').classList.toggle('open'); });
$('nav').addEventListener('click', (event) => { const nav = event.target.closest('[data-nav]'); if (nav) { selectedCategory = nav.dataset.nav; loadCatalog(); } $('nav').classList.remove('open'); });
$('#searchBtn').addEventListener('click', () => { const query = window.prompt('What are you looking for?'); if (!query) return; const found = catalog.find((p) => p.name.toLowerCase().includes(query.toLowerCase()) || p.category.toLowerCase().includes(query.toLowerCase())); if (found) { selectedCategory = found.category; loadCatalog(); $('#collection').scrollIntoView({behavior:'smooth'}); } else toast('No exact match. Explore all of our pieces.'); });
$('#newsletterForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget); const message = $('#newsletterMessage');
  try { const response = await fetch('/api/enquiries', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:form.get('name'),email:form.get('email'),message:'Please add me to the Aurelia updates list.'})}); const result = await response.json(); if (!response.ok) throw new Error(result.detail || 'Could not submit.'); message.textContent = 'You’re on the list. Look out for a note from us soon.'; event.currentTarget.reset(); }
  catch { message.textContent = 'We could not save that just now. Please try again.'; }
});
loadCatalog().catch(() => { $('#products').innerHTML = '<p>We could not load the collection. Refresh to try again.</p>'; });
loadRates().catch(() => {});
window.setInterval(() => loadRates(false), 30 * 1000);
