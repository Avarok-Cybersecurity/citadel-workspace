import { Trace } from '@/components/loading/Trace';
import { useState, useRef, useCallback , type RefObject , type ChangeEvent , type DragEvent } from 'react';
import { Upload, X } from 'lucide-react';
import type { ImageUploadKind } from './image-upload-kinds';
import { processAvatarImage, validateAvatarFile, avatarToDataUrl, avatarSource } from '@/lib/image-processor';
import { photoDecoder } from '@/lib/photo-decode/photo-decoder-browser';
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { activateOnKey } from '@/lib/a11y';
import { isPhotoRefusal, type PhotoRefusal } from '@/lib/photo-decode/photo-refusal';
import { AvatarPhotoRefusal } from './AvatarPhotoRefusal';

interface AvatarUploadProps {
  /** A profile picture or a workspace icon: its size, shape and labels. */
  kind: ImageUploadKind;
  currentAvatar?: string; // Base64-encoded current avatar
  onAvatarChange: (base64Data: string | null) => void;
  disabled?: boolean;
}

export function AvatarUpload({ kind, currentAvatar, onAvatarChange, disabled = false }: AvatarUploadProps): JSX.Element {
  const Placeholder: ImageUploadKind['placeholder'] = kind.placeholder;
  const [preview, setPreview] = useState<string | null>(
    currentAvatar ? avatarToDataUrl(currentAvatar) : null
  );
  const [isDragActive, setIsDragActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ readonly refusal: PhotoRefusal; readonly file: File } | null>(null);
  const fileInputRef: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);

  const handleFile: (file: File) => Promise<void> = useCallback(async (file: File): Promise<void> => {
    setError(null);
    setRefused(null);

    // Validate file
    const validation: ReturnType<typeof validateAvatarFile> = validateAvatarFile(file);
    if (!validation.isValid) {
      setError(validation.error || 'Invalid file');
      return;
    }

    setIsProcessing(true);
    try {
      const source: Blob | PhotoRefusal | string = await avatarSource(file, photoDecoder.decode);
      if (typeof source === 'string') {
        setError(source);
        return;
      }
      if (isPhotoRefusal(source)) {
        setRefused({ refusal: source, file });
        return;
      }
      const base64: string = await processAvatarImage(source, kind.maxDimension);
      const dataUrl: string = avatarToDataUrl(base64);
      setPreview(dataUrl);
      onAvatarChange(base64);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process image');
    } finally {
      setIsProcessing(false);
    }
  }, [onAvatarChange, kind.maxDimension]);

  const handleDrop: (e: React.DragEvent<HTMLDivElement>) => void = useCallback((e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);

    if (disabled) return;

    const file: File = e.dataTransfer.files[0];
    if (file) {
      runAsyncSetup(async () => {
        await handleFile(file);
      });
    }
  }, [disabled, handleFile]);

  const handleDragOver: (e: React.DragEvent<HTMLDivElement>) => void = useCallback((e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) {
      setIsDragActive(true);
    }
  }, [disabled]);

  const handleDragLeave: (e: React.DragEvent<HTMLDivElement>) => void = useCallback((e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
  }, []);

  const handleClick: () => void = useCallback((): void => {
    if (!disabled && fileInputRef.current) {
      fileInputRef.current.click();
    }
  }, [disabled]);

  const handleInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void = useCallback((e: React.ChangeEvent<HTMLInputElement>): void => {
    const file: File | undefined = e.target.files?.[0];
    if (file) {
      runAsyncSetup(async () => {
        await handleFile(file);
      });
    }
    // Reset input so the same file can be selected again
    e.target.value = '';
  }, [handleFile]);

  const handleRemove: (e: React.MouseEvent) => void = useCallback((e: React.MouseEvent): void => {
    e.stopPropagation();
    setPreview(null);
    setError(null);
    setRefused(null);
    onAvatarChange(null);
  }, [onAvatarChange]);

  return (
    <div className="flex flex-col items-center gap-3">
      <div
        onClick={handleClick}
        role="button"
        tabIndex={0}
        // Its only content is the preview image or a placeholder icon, so
        // without this a screen reader announces "button" and nothing else.
        aria-label={preview ? kind.labels.change : kind.labels.upload}
        aria-disabled={disabled}
        onKeyDown={activateOnKey(handleClick)}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        className={`
          relative w-32 h-32 ${kind.shape === 'circle' ? 'rounded-full' : 'rounded-xl'} overflow-hidden cursor-pointer
          border-2 border-dashed transition-all duration-200
          ${disabled ? 'opacity-50 cursor-not-allowed' : ''}
          ${isDragActive ? 'border-primary-accent bg-primary-accent/10' : 'border-border hover:border-border'}
          ${isProcessing ? 'animate-pulse' : ''}
        `}
      >
        {preview ? (
          <>
            <img
              src={preview}
              alt={kind.labels.previewAlt}
              className="w-full h-full object-cover"
            />
            {!disabled && (
              <button
                aria-label={kind.labels.remove}
                onClick={handleRemove}
                className="absolute top-0 right-0 p-1 bg-destructive rounded-full transform translate-x-1/4 -translate-y-1/4 hover:bg-destructive transition-colors"
              >
                <X className="h-3 w-3 text-foreground" />
              </button>
            )}
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-muted">
            {isProcessing ? (
              <Trace className="h-8 w-8" label="Preparing the picture" />
            ) : (
              <>
                <Placeholder className="h-12 w-12 text-muted-foreground" />
                <Upload className="h-5 w-5 text-muted-foreground mt-1" />
              </>
            )}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,.heic,.heif,image/tiff,.tif,.tiff"
          onChange={handleInputChange}
          className="hidden"
          disabled={disabled}
        />
      </div>

      <p className="text-xs text-muted-foreground">
        {isDragActive ? 'Drop image here' : 'Click or drag to upload'}
      </p>

      {error && (
        <p role="alert" className="text-xs text-destructive-emphasis">{error}</p>
      )}
      {refused && (
        <AvatarPhotoRefusal refusal={refused.refusal} chooseAnother={handleClick} again={(): Promise<void> => handleFile(refused.file)} />
      )}
    </div>
  );
}
