import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  FileText,
  Upload,
  Download,
  Eye,
  Trash2,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { userService, type UserDocumentItem } from "../../../services/userService";
import { getErrorMessage } from "../../../utils/errorHandling";
import Button from "../../common/Button";
import { cn } from "../../../lib/utils";

const DOCUMENT_CATEGORIES = [
  "ID Proof",
  "Education",
  "Experience",
  "Offer / Contract",
  "Bank / Tax",
  "Other",
];

const formatFileSize = (bytes: number): string => {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

interface UserDocumentsPanelProps {
  userId: string;
  canManage?: boolean;
  compact?: boolean;
}

export const UserDocumentsPanel: React.FC<UserDocumentsPanelProps> = ({
  userId,
  canManage = true,
  compact = false,
}) => {
  const [documents, setDocuments] = useState<UserDocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("ID Proof");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchDocuments = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await userService.getDocuments(userId);
      setDocuments(list);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load documents") as string);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("File size must be 10 MB or less.");
      return;
    }
    setError(null);
    setSelectedFile(file);
    if (!title.trim()) {
      const baseName = file.name.replace(/\.[^/.]+$/, "");
      setTitle(baseName);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !userId) return;

    setUploading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const created = await userService.uploadDocument(
        userId,
        selectedFile,
        title.trim() || selectedFile.name,
        category
      );
      setDocuments((prev) => [created, ...prev]);
      setSelectedFile(null);
      setTitle("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSuccessMsg("Document uploaded successfully.");
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to upload document") as string);
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadOrPreview = async (doc: UserDocumentItem, preview: boolean) => {
    setDownloadingId(doc._id);
    setError(null);
    try {
      const blob = await userService.downloadDocument(userId, doc._id, preview);
      const url = URL.createObjectURL(blob);
      if (preview) {
        window.open(url, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = doc.fileName || `${doc.title}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Failed to access document") as string);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (doc: UserDocumentItem) => {
    setDeletingId(doc._id);
    setError(null);
    setSuccessMsg(null);
    try {
      await userService.deleteDocument(userId, doc._id);
      setDocuments((prev) => prev.filter((item) => item._id !== doc._id));
      setSuccessMsg("Document deleted.");
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to delete document") as string);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-error/10 border border-error/20 text-error text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-success/10 border border-success/20 text-success text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {canManage && (
        <form
          onSubmit={handleUpload}
          className={cn(
            "rounded-2xl border border-dashed border-border bg-muted/20 p-4 space-y-3",
            compact && "p-3.5"
          )}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground-tertiary mb-1">
                Document Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Aadhar Card, Offer Letter"
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-foreground-tertiary mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.zip"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-border bg-surface hover:bg-muted/40 text-sm font-medium text-foreground transition-colors cursor-pointer truncate"
            >
              <Upload className="w-4 h-4 text-primary shrink-0" />
              <span className="truncate">
                {selectedFile
                  ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})`
                  : "Choose file (PDF, Image, Doc, Excel - max 10MB)"}
              </span>
            </button>

            <Button
              type="submit"
              disabled={!selectedFile || uploading}
              className="rounded-xl px-4 py-2.5 text-sm font-bold shrink-0"
              startIcon={
                uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />
              }
            >
              {uploading ? "Uploading..." : "Upload"}
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-8 text-foreground-tertiary text-sm gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading documents...</span>
        </div>
      ) : documents.length === 0 ? (
        <div className="text-center py-8 rounded-2xl border border-border/50 bg-muted/10">
          <FileText className="w-8 h-8 text-foreground-tertiary/50 mx-auto mb-2" />
          <p className="text-sm font-semibold text-foreground-secondary">No documents uploaded yet</p>
          <p className="text-xs text-foreground-tertiary mt-0.5">
            Upload ID proofs, offer letters, certificates, or other employee files.
          </p>
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {documents.map((doc) => {
            const isPreviewable =
              doc.mimeType?.startsWith("image/") || doc.mimeType === "application/pdf";
            const uploaderName = doc.uploadedBy?.personalInfo
              ? `${doc.uploadedBy.personalInfo.firstName || ""} ${doc.uploadedBy.personalInfo.lastName || ""}`.trim()
              : "";

            return (
              <div
                key={doc._id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border/60 bg-surface hover:bg-muted/20 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-foreground truncate">{doc.title}</p>
                      <span className="px-2 py-0.5 rounded-md bg-muted text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
                        {doc.category || "Other"}
                      </span>
                    </div>
                    <p className="text-xs text-foreground-tertiary truncate">
                      {doc.fileName} • {formatFileSize(doc.fileSize)} •{" "}
                      {new Date(doc.createdAt).toLocaleDateString()}
                      {uploaderName ? ` • by ${uploaderName}` : ""}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {isPreviewable && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDownloadOrPreview(doc, true)}
                      disabled={downloadingId === doc._id}
                      className="w-8 h-8 rounded-lg hover:bg-primary/10 hover:text-primary text-foreground-secondary"
                      title="Preview"
                    >
                      <Eye className="w-4 h-4" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDownloadOrPreview(doc, false)}
                    disabled={downloadingId === doc._id}
                    className="w-8 h-8 rounded-lg hover:bg-primary/10 hover:text-primary text-foreground-secondary"
                    title="Download"
                  >
                    {downloadingId === doc._id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                  </Button>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(doc)}
                      disabled={deletingId === doc._id}
                      className="w-8 h-8 rounded-lg hover:bg-error/10 hover:text-error text-foreground-secondary"
                      title="Delete"
                    >
                      {deletingId === doc._id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface UserDocumentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: {
    _id: string;
    employeeId?: string;
    personalInfo: {
      firstName: string;
      lastName: string;
    };
  } | null;
  canManage?: boolean;
}

const UserDocumentsModal: React.FC<UserDocumentsModalProps> = ({
  isOpen,
  onClose,
  user,
  canManage = true,
}) => {
  if (!isOpen || !user) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-surface rounded-2xl border border-border shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-muted/20">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">
                Employee Documents
              </h3>
              <p className="text-xs text-foreground-tertiary">
                {user.personalInfo.firstName} {user.personalInfo.lastName}
                {user.employeeId ? ` (${user.employeeId})` : ""}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-foreground-secondary hover:bg-muted"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-6">
          <UserDocumentsPanel userId={user._id} canManage={canManage} compact />
        </div>
      </div>
    </div>
  );
};

export default UserDocumentsModal;
