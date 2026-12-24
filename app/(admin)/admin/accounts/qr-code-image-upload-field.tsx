'use client';

import { useEffect, useRef, useState } from 'react';
import { formatFileSizeForDisplay } from '@/src/lib/admin-display-formatters';

export interface QrCodeImageUploadFieldProps {
  inputId: string;
  inputName: string;
  label?: string;
  hint?: string;
  existingImageUrl?: string | null;
  existingImageLabel?: string;
  removeInputName?: string;
}

const QR_CODE_ACCEPTED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const QR_CODE_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;
const DEFAULT_FIELD_HINT = '用户扫码后看到的收款码图片，用于展示在支付页面上。';

interface SelectedQrCodeFile {
  file: File;
  previewUrl: string;
}

function validateQrCodeFile(file: File): string | null {
  if (!QR_CODE_ACCEPTED_MIME_TYPES.includes(file.type)) {
    return '仅支持 PNG、JPEG、WebP 格式的图片';
  }
  if (file.size > QR_CODE_MAX_FILE_SIZE_BYTES) {
    return '图片体积不能超过 2MB';
  }
  return null;
}

export function QrCodeImageUploadField({
  inputId,
  inputName,
  label = '收款码图片',
  hint = DEFAULT_FIELD_HINT,
  existingImageUrl = null,
  existingImageLabel = '当前收款码',
  removeInputName
}: QrCodeImageUploadFieldProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<SelectedQrCodeFile | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [shouldRemoveExistingImage, setShouldRemoveExistingImage] = useState(false);

  useEffect(() => {
    return () => {
      if (selectedFile) URL.revokeObjectURL(selectedFile.previewUrl);
    };
  }, [selectedFile]);

  function applyFileSelection(file: File | null): void {
    if (!file) {
      setSelectedFile((previous) => {
        if (previous) URL.revokeObjectURL(previous.previewUrl);
        return null;
      });
      setValidationError(null);
      return;
    }
    const errorMessage = validateQrCodeFile(file);
    if (errorMessage) {
      setValidationError(errorMessage);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setValidationError(null);
    setShouldRemoveExistingImage(false);
    setSelectedFile((previous) => {
      if (previous) URL.revokeObjectURL(previous.previewUrl);
      return { file, previewUrl: URL.createObjectURL(file) };
    });
  }

  function handleClearSelection(): void {
    applyFileSelection(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleRemoveButtonClick(): void {
    if (selectedFile) {
      handleClearSelection();
      return;
    }
    if (existingImageUrl) {
      setShouldRemoveExistingImage((previous) => !previous);
    }
  }

  const showsExistingImage = Boolean(existingImageUrl) && !selectedFile && !shouldRemoveExistingImage;
  const hasVisibleImage = Boolean(selectedFile) || showsExistingImage;
  const clearButtonLabel = shouldRemoveExistingImage && !selectedFile ? '撤销移除' : '移除';
  const showClearButton = Boolean(selectedFile) || Boolean(existingImageUrl) || shouldRemoveExistingImage;

  return (
    <div className="wopay-upload-field wopay-field-span">
      <span className="wopay-field-label" id={`${inputId}-label`}>
        {label}
      </span>
      <div
        className="wopay-upload-dropzone"
        data-has-file={hasVisibleImage ? 'true' : 'false'}
        data-dragging={isDragging ? 'true' : 'false'}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          const droppedFile = event.dataTransfer.files?.[0] ?? null;
          if (fileInputRef.current && droppedFile) {
            const transfer = new DataTransfer();
            transfer.items.add(droppedFile);
            fileInputRef.current.files = transfer.files;
          }
          applyFileSelection(droppedFile);
        }}
      >
        <label className="wopay-upload-label" htmlFor={inputId}>
          {selectedFile ? (
            <span className="wopay-upload-preview">
              <img
                className="wopay-upload-thumb"
                src={selectedFile.previewUrl}
                alt="所选收款码图片预览"
              />
              <span className="wopay-upload-preview-meta">
                <strong>{selectedFile.file.name}</strong>
                <span>{formatFileSizeForDisplay(selectedFile.file.size)} · 点击可重新选择</span>
              </span>
            </span>
          ) : showsExistingImage ? (
            <span className="wopay-upload-preview">
              <img className="wopay-upload-thumb" src={existingImageUrl ?? undefined} alt="当前收款码图片" />
              <span className="wopay-upload-preview-meta">
                <strong>{existingImageLabel}</strong>
                <span>点击可替换为新图片</span>
              </span>
            </span>
          ) : (
            <span className="wopay-upload-placeholder">
              <span className="wopay-upload-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 16V5" />
                  <path d="m8 8.5 4-4 4 4" />
                  <path d="M4.5 15.5v2.5A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-2.5" />
                </svg>
              </span>
              <span className="wopay-upload-title">
                {shouldRemoveExistingImage ? '已标记移除，保存后生效' : '点击选择或拖拽图片到此处'}
              </span>
              <span className="wopay-upload-subtitle">
                {shouldRemoveExistingImage
                  ? '点击右侧按钮可撤销，或点击此处选择一张新图片'
                  : '支持 PNG / JPEG / WebP，单张不超过 2MB'}
              </span>
            </span>
          )}
          <input
            ref={fileInputRef}
            id={inputId}
            className="wopay-visually-hidden"
            type="file"
            name={inputName}
            accept="image/png,image/jpeg,image/webp"
            aria-labelledby={`${inputId}-label`}
            onChange={(event) => applyFileSelection(event.target.files?.[0] ?? null)}
          />
        </label>
        {showClearButton ? (
          <button className="wopay-upload-clear" type="button" onClick={handleRemoveButtonClick}>
            {clearButtonLabel}
          </button>
        ) : null}
        {removeInputName ? (
          <input
            type="hidden"
            name={removeInputName}
            value={shouldRemoveExistingImage ? '1' : '0'}
          />
        ) : null}
      </div>
      {validationError ? (
        <p className="wopay-field-error" role="alert">
          {validationError}
        </p>
      ) : (
        <p className="wopay-field-hint">{hint}</p>
      )}
    </div>
  );
}
