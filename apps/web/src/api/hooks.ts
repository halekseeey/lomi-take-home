import type { DocumentType, ReviewRequest } from "@lomi/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  deleteDocument,
  getDocument,
  getDocuments,
  getVersions,
  getVersionText,
  postDocument,
  postRetry,
  postReview,
  postVersion,
} from "./client.ts";
import { keys } from "./keys.ts";
import { pollInterval } from "./polling.ts";

export function useDocuments() {
  return useQuery({
    queryKey: keys.list,
    queryFn: getDocuments,
    refetchInterval: (query) => pollInterval(query.state.data?.documents.map((d) => d.latestVersion.status) ?? []),
  });
}

export function useVersions(id: string) {
  return useQuery({
    queryKey: keys.versions(id),
    queryFn: () => getVersions(id),
    refetchInterval: (query) => pollInterval(query.state.data?.versions.map((v) => v.status) ?? []),
  });
}

/** One version's detail; stays disabled until the page has decided which version to show. */
export function useDocumentDetail(id: string, version: number | undefined) {
  return useQuery({
    queryKey: keys.document(id, version ?? 0),
    queryFn: () => getDocument(id, version ?? 0),
    enabled: version !== undefined,
    refetchInterval: (query) => pollInterval(query.state.data ? [query.state.data.version.status] : []),
  });
}

/** Parsed text of a version; polls only while the worker has not parsed it yet. */
export function useVersionText(id: string, version: number | undefined) {
  return useQuery({
    queryKey: keys.text(id, version ?? 0),
    queryFn: () => getVersionText(id, version ?? 0),
    enabled: version !== undefined,
    refetchInterval: (query) => (query.state.data && query.state.data.text === null ? pollInterval(["queued"]) : false),
  });
}

/** Refreshes every document list, detail and version list. */
export function useInvalidateDocuments() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: keys.documents });
}

/** Posts a review. The caller invalidates, so a card can finish its exit animation first. */
export function useReviewValue(valueId: string) {
  return useMutation({ mutationFn: (body: ReviewRequest) => postReview(valueId, body) });
}

export function useUploadDocument() {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (input: { type: DocumentType; file: File }) => postDocument(input.type, input.file),
    onSuccess: invalidate,
  });
}

export function useUploadVersion(documentId: string) {
  const invalidate = useInvalidateDocuments();
  return useMutation({
    mutationFn: (file: File) => postVersion(documentId, file),
    onSuccess: invalidate,
  });
}

/** Deletes a document. Only the list is refreshed: the deleted document's own queries must not refetch a 404. */
export function useDeleteDocument(documentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteDocument(documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.list });
    },
  });
}

export function useRetry(documentId: string) {
  const invalidate = useInvalidateDocuments();
  return useMutation({ mutationFn: () => postRetry(documentId), onSuccess: invalidate });
}
