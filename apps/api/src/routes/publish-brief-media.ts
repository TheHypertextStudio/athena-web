/** The pictures, video, and audio a live public brief shows, served against its current text. */
import { NotFoundError } from '../error';
import type { BriefLocator } from './publish-brief';
import { publishedDescription, resolvePublication } from './publish-brief';
import { requireLiveBriefImage, requireLiveBriefMedia } from './publish-resources';

/** The storage fields needed to serve one image from a currently live public brief. */
export interface PublicBriefImage {
  /** The immutable blob-store key. */
  readonly blobKey: string;
  /** The allowlisted raster MIME type recorded at upload. */
  readonly mimeType: string;
}

/**
 * Resolve one image for an anonymous reader, against the live description.
 *
 * @param locator - The same live locator used for the brief document.
 * @param imageId - The image blob named by the public route.
 * @returns The org-owned blob fields when the current description still references the image.
 * @throws {NotFoundError} When the publication, record, reference, or image is not currently live.
 */
export async function loadPublicBriefImage(
  locator: BriefLocator,
  imageId: string,
): Promise<PublicBriefImage> {
  const resolved = await resolvePublication(locator);
  const description = await publishedDescription(resolved);
  return requireLiveBriefImage(resolved.organizationId, description, imageId);
}

/**
 * Resolve one video or audio file for an anonymous reader, against the live description.
 *
 * @throws {NotFoundError} When the publication, record, reference, or file is not currently live, or
 *   the brief was published before Docket shared video and audio.
 */
export async function loadPublicBriefMedia(
  locator: BriefLocator,
  mediaId: string,
): ReturnType<typeof requireLiveBriefMedia> {
  const resolved = await resolvePublication(locator);
  if (!resolved.sharesMedia) throw new NotFoundError('Brief not found');
  const description = await publishedDescription(resolved);
  return requireLiveBriefMedia(resolved.organizationId, description, mediaId);
}
