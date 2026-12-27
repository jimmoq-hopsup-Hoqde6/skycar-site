/** Shrinks a photo to an upload-sized JPEG. Redrawing it also drops hidden details such as location.
 * `square` cuts a portrait to 800 pixels, keeping more of the top, where the face is. */
export async function preparePhoto(file: File, name: string, square = false, maxBytes = 900_000) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 60_000_000) throw new Error('This photo is too large. Choose a smaller copy.');
    const side = Math.min(bitmap.width,bitmap.height);
    if (square && side < 300) throw new Error('This photo is too small. Choose a larger one.');
    const [left,top,width,height] = square ? [(bitmap.width-side)/2,(bitmap.height-side)/4,side,side] : [0,0,bitmap.width,bitmap.height];
    const scale = Math.min(1,(square ? 800 : 1200) / Math.max(width,height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(width*scale)); canvas.height = Math.max(1,Math.round(height*scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare this photo. Try another image.');
    context.fillStyle = '#fff'; context.fillRect(0,0,canvas.width,canvas.height); context.drawImage(bitmap,left,top,width,height,0,0,canvas.width,canvas.height);
    let quality = 0.78;
    let blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,'image/jpeg',quality));
    while (blob && blob.size > maxBytes && Math.max(canvas.width, canvas.height) > 320) {
      const shrink = Math.min(0.85, Math.sqrt(maxBytes / blob.size));
      canvas.width = Math.max(1, Math.floor(canvas.width * shrink));
      canvas.height = Math.max(1, Math.floor(canvas.height * shrink));
      context.fillStyle = '#fff'; context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(bitmap,left,top,width,height,0,0,canvas.width,canvas.height);
      quality = 0.74;
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,'image/jpeg',quality));
    }
    if (!blob || blob.size < 128 || blob.size > maxBytes) throw new Error('Could not prepare this photo. Try a smaller image.');
    return new File([blob],name,{type:'image/jpeg'});
  } finally { bitmap.close(); }
}
