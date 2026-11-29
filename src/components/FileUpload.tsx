'use client';

import React, { useRef, useState } from 'react';

interface FileUploadProps {
  onFileSelect: (file: File) => void;
  accept?: string;
  label?: string;
}

export function FileUpload({ onFileSelect, accept = '.xlsx,.xls', label = 'Drop your file here, or click to browse' }: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      setFileName(file.name);
      onFileSelect(file);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      setFileName(file.name);
      onFileSelect(file);
    }
  };

  return (
    <div 
      className={`w-full p-8 border-2 border-dashed rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-olive flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
        isDragging ? 'border-brand-olive bg-brand-lime/10' : 'bg-brand-cream-50 hover:bg-brand-olive-50'
      }`}
      onClick={() => fileInputRef.current?.click()}
      // MM-16: the drop area is the only way to pick a file, so it is a button for the keyboard and screen readers too.
      role="button"
      tabIndex={0}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInputRef.current?.click();
        }
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input 
        type="file" 
        aria-label={label}
        tabIndex={-1}
        className="hidden" 
        ref={fileInputRef} 
        onChange={handleChange} 
        accept={accept}
      />
      <div className="w-12 h-12 mb-4 rounded-full bg-brand-olive-100 flex items-center justify-center text-2xl text-slate-500">
        📄
      </div>
      <p className="text-slate-900 font-medium mb-1">
        {fileName ? `Selected: ${fileName}` : label}
      </p>
      {!fileName && (
        <p className="text-slate-500 text-sm">
          Supports {accept.split(',').join(', ')}
        </p>
      )}
    </div>
  );
}
