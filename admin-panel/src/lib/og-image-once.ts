/** Fixed Open Graph images are drawn once per process; simultaneous first requests share the drawing. */
const drawn = new Map<string, Promise<{ body: ArrayBuffer; headers: [string, string][] }>>();

export async function drawOnce(key: string, draw: () => Response): Promise<Response> {
  let image = drawn.get(key);
  if (!image) {
    image = (async () => {
      const response = draw();
      return { body: await response.arrayBuffer(), headers: [...response.headers] };
    })();
    drawn.set(key, image);
    image.catch(() => drawn.delete(key)); // a failed drawing is tried again
  }
  const { body, headers } = await image;
  return new Response(body, { headers });
}
