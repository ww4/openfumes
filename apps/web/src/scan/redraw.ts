/** Large enough for every price on a pump or a sign to stay readable, small enough to send on mobile data */
const MAX_SIDE = 3072;

/**
 * A photo drawn again as a plain JPEG. What a camera writes into a photo, such as where and when it was taken and on
 * which phone, is not drawn, so it is left out.
 */
export async function redraw(photo: Blob): Promise<Blob> {
  const image = await createImageBitmap(photo);
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const [width, height] = [Math.round(image.width * scale), Math.round(image.height * scale)];
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.drawImage(image, 0, 0, width, height);
  image.close();
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
}
