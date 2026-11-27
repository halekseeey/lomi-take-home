import { correctionError, formatHint, sameValue, type ExtractedValueDto, type ReviewRequest } from '@lomi/core';
import { motion } from 'motion/react';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';

import { ApiError, errorMessage } from '#src/api/client.ts';
import { useInvalidateDocuments, useReviewValue } from '#src/api/hooks.ts';
import { Expandable } from '#src/components/Expandable.tsx';
import { PendingButton } from '#src/components/PendingButton.tsx';
import { scrollBelowHeader } from '#src/components/PageHeader.tsx';
import { QuoteDialog } from '#src/components/QuoteDialog.tsx';
import { Badge } from '#src/components/ui/badge.tsx';
import { Button } from '#src/components/ui/button.tsx';
import { Card } from '#src/components/ui/card.tsx';
import { Input } from '#src/components/ui/input.tsx';
import { Textarea } from '#src/components/ui/textarea.tsx';
import { Tooltip, TooltipContent, TooltipTrigger } from '#src/components/ui/tooltip.tsx';
import { StateStripe } from '#src/components/StateStripe.tsx';
import { describeReview, fieldLabel } from '#src/lib/format.ts';
import { valueTone } from '#src/lib/status.ts';
import { cn } from '#src/lib/utils.ts';

/** DOM id of a card, so the page can scroll to it and focus it. */
export function valueDomId(valueId: string): string {
	return `value-${valueId}`;
}

interface ValueCardProps {
	value: ExtractedValueDto;
	/** Number of the version this one was compared to, for "changed since vN". */
	comparedTo: number | null;
	readOnly: boolean;
	documentId: string;
	/** Number of the version this card belongs to; the quote dialog shows that version's text. */
	version: number;
	/** True briefly after a jump from the header counts landed on this card. */
	highlighted: boolean;
	/** Called after a review was saved, so the page can move keyboard focus on. */
	onReviewed: (valueId: string) => void;
}

/** One extracted value or gap: what it says, where, what changed, and the review actions. */
export function ValueCard({ value, comparedTo, readOnly, documentId, version, highlighted, onReviewed }: ValueCardProps) {
	const headingId = useId();
	const formId = useId();
	const hintId = useId();
	const messageId = useId();
	const correctRef = useRef<HTMLButtonElement>(null);
	const valueInputId = useId();
	const noteInputId = useId();
	const [editing, setEditing] = useState(false);
	const [draftValue, setDraftValue] = useState(value.effectiveValue ?? '');
	const [draftNote, setDraftNote] = useState('');
	const [formError, setFormError] = useState<string | null>(null);
	const review = useReviewValue(value.id);
	const invalidate = useInvalidateDocuments();

	const isGap = value.value === null;
	const isPending = value.reviewState === 'pending';
	const tone = valueTone(value);
	const previous = value.carry === 'changed' ? value.previous : null;
	const previousLabel = comparedTo === null ? 'the previous version' : `v${comparedTo}`;
	const label = fieldLabel(value.field);

	function submit(body: ReviewRequest) {
		if (review.isPending) return;
		review.mutate(body, {
			onSuccess: (saved) => {
				// The API decides: a correction equal to the extracted value is saved as an approve.
				const done = saved.reviewState === 'corrected' ? 'corrected' : isGap ? 'confirmed missing' : 'approved';
				toast.success(`${label} ${done}`);
				setEditing(false);
				onReviewed(value.id);
				// The list animates the card to its new place when the refreshed data arrives.
				void invalidate();
			},
			onError: (error) => {
				// A 409 means the page shows a version that is no longer the latest extracted one.
				if (error instanceof ApiError && error.status === 409) void invalidate();
			}
		});
	}

	function submitCorrection(event: FormEvent) {
		event.preventDefault();
		const trimmed = draftValue.trim();
		if (!trimmed) {
			setFormError('Enter a value, or cancel.');
			return;
		}
		// The API stays the source of truth; this only spares a round trip for an obviously bad value.
		if (correctionError(value.fieldType, trimmed)) return;
		setFormError(null);
		const note = draftNote.trim();
		submit(note ? { action: 'correct', value: trimmed, note } : { action: 'correct', value: trimmed });
	}

	/** Closes the form (Cancel or Esc) and hands focus back to the button that opened it. */
	function closeForm() {
		setEditing(false);
		setFormError(null);
		correctRef.current?.focus();
	}

	function openForm() {
		review.reset();
		setFormError(null);
		setDraftValue(value.effectiveValue ?? '');
		setEditing(true);
	}

	// While the typed value means the same as the extracted one, saving it approves instead of correcting.
	const formatError = draftValue.trim() ? correctionError(value.fieldType, draftValue) : null;
	const hint = formatHint(value.fieldType);
	const typedSameAsExtracted =
		formatError === null && value.value !== null && sameValue(value.fieldType, draftValue, value.value);
	const error = formError ?? (review.error ? errorMessage(review.error) : null);

	return (
		// layout="position" slides the card to its new place without stretching its content.
		<motion.div layout="position">
			<article
				id={valueDomId(value.id)}
				tabIndex={-1}
				aria-labelledby={headingId}
				className={cn(
					scrollBelowHeader,
					'rounded-xl outline-none ring-2 ring-transparent motion-safe:transition-shadow motion-safe:duration-200 motion-safe:ease-out',
					highlighted && (tone === 'error' ? 'ring-error-edge' : 'ring-attention-edge')
				)}
			>
				<Card className="relative gap-3 overflow-hidden">
					{/* An inner element, so the stripe follows the card's rounded corners. */}
					<StateStripe tone={tone} />
					<div className="flex flex-wrap items-center gap-2 px-4">
						<h3 id={headingId} className="font-semibold">
							{label}
						</h3>
						<StateBadges
							value={value}
							comparedTo={comparedTo}
							previousLabel={previousLabel}
							changed={previous !== null}
						/>
					</div>

					<div className="flex flex-col gap-3 px-4">
						{previous && (
							<div className="rounded-md border border-dashed p-2 text-sm">
								<p className="text-xs font-medium text-muted-foreground">Previous value in {previousLabel}</p>
								{previous.effectiveValue === null ? (
									<p className="text-muted-foreground">No value found</p>
								) : (
									<p className="line-through">{previous.effectiveValue}</p>
								)}
								{previous.review && (
									<p className="text-xs text-muted-foreground">
										{describeReview(previous.review, previous.value === null)}
										{previous.review.note && ` · Note: ${previous.review.note}`}
									</p>
								)}
							</div>
						)}

						<ValueBody value={value} />

						{isPending && value.carry === 'unchanged' && (
							<p className="text-xs text-muted-foreground">Same as {previousLabel}</p>
						)}

						{value.evidence && (
							<QuoteDialog
								documentId={documentId}
								version={version}
								field={value.field}
								value={value.effectiveValue}
								quote={value.evidence}
							/>
						)}
					</div>

					{!readOnly && (
						// No gap in this column: the expanding blocks carry their own spacing, so nothing jumps at the end of a collapse.
						<div className="flex flex-col px-4">
							<div className="flex flex-wrap gap-2">
								{isPending && (
									<PendingButton
										size="sm"
										pending={review.isPending}
										onClick={() => submit({ action: 'approve' })}
									>
										{isGap ? 'Confirm missing' : 'Approve'}
									</PendingButton>
								)}
								<Button
									ref={correctRef}
									variant={isPending ? 'outline' : 'ghost'}
									size="sm"
									disabled={review.isPending}
									aria-expanded={editing}
									aria-controls={formId}
									onClick={editing ? closeForm : openForm}
								>
									{isPending ? (isGap ? 'Enter value' : 'Correct') : 'Correct'}
								</Button>
							</div>
							<Expandable show={editing}>
								<form
									id={formId}
									className="flex flex-col gap-3"
									onSubmit={submitCorrection}
									onKeyDown={(event) => {
										if (event.key === 'Escape' && !review.isPending) {
											event.stopPropagation();
											closeForm();
										}
									}}
								>
									<div className="flex flex-col gap-1.5">
										<label htmlFor={valueInputId} className="text-sm font-medium">
											Value
										</label>
										<Input
											id={valueInputId}
											value={draftValue}
											onChange={(event) => setDraftValue(event.target.value)}
											aria-invalid={formError || formatError ? true : undefined}
											aria-describedby={hint ? `${hintId} ${messageId}` : messageId}
											autoFocus
										/>
										{hint && (
											<p id={hintId} className="text-xs text-muted-foreground">
												{hint}
											</p>
										)}
										<FormMessage id={messageId}>
											{formatError ? (
												<span className="text-error-text">{formatError}</span>
											) : typedSameAsExtracted ? (
												'Same as the extracted value. It will be saved as approved.'
											) : null}
										</FormMessage>
									</div>
									<div className="flex flex-col gap-1.5">
										<label htmlFor={noteInputId} className="text-sm font-medium">
											Note (optional)
										</label>
										<Textarea
											id={noteInputId}
											value={draftNote}
											onChange={(event) => setDraftNote(event.target.value)}
										/>
									</div>
									<div className="flex gap-2">
										<PendingButton
											type="submit"
											size="sm"
											pending={review.isPending}
											disabled={formatError !== null}
										>
											{typedSameAsExtracted
												? draftNote.trim()
													? 'Approve with note'
													: 'Approve'
												: 'Save correction'}
										</PendingButton>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											disabled={review.isPending}
											onClick={closeForm}
										>
											Cancel
										</Button>
									</div>
								</form>
							</Expandable>
							<InlineError message={error} />
						</div>
					)}
				</Card>
			</article>
		</motion.div>
	);
}

/**
 * One message slot under a form field. Its height is fixed (two lines of text-xs, the longest
 * message on a narrow screen), so swapping the same-value hint for a format error never changes
 * the form's height; only the text changes, with a short crossfade. It is a polite live region,
 * so the change is announced.
 */
function FormMessage({ id, children }: { id: string; children: ReactNode }) {
	const text = typeof children === 'string' ? children : null;
	return (
		<div id={id} data-slot="form-message" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
			{children !== null && (
				// Keyed by the text, so a new message fades in over the old one's place.
				<p
					key={text ?? 'node'}
					className="line-clamp-2 motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in"
				>
					{children}
				</p>
			)}
		</div>
	);
}

/** An error line that opens and closes with the card's other expanding parts; it keeps its text while closing. */
function InlineError({ message }: { message: string | null }) {
	const [shown, setShown] = useState(message);
	if (message && message !== shown) setShown(message);
	return (
		<Expandable show={message !== null}>
			<p role="alert" className="text-sm text-error-text">
				{shown}
			</p>
		</Expandable>
	);
}

function StateBadges({
	value,
	comparedTo,
	previousLabel,
	changed
}: {
	value: ExtractedValueDto;
	comparedTo: number | null;
	previousLabel: string;
	changed: boolean;
}) {
	const isGap = value.value === null;
	return (
		<>
			{changed && (
				<Tooltip>
					<TooltipTrigger asChild>
						<Badge variant="attention">
							changed since {comparedTo === null ? 'the previous version' : `v${comparedTo}`}
						</Badge>
					</TooltipTrigger>
					<TooltipContent>
						The value or its quote differs from {previousLabel}, so the earlier review does not apply.
					</TooltipContent>
				</Tooltip>
			)}
			{value.reviewState === 'pending' && (
				<Badge variant={isGap ? 'error' : 'attention'}>{isGap ? 'Gap' : 'Needs review'}</Badge>
			)}
			{value.reviewState === 'approved' && <Badge variant="done">{isGap ? 'Confirmed missing' : 'Approved'}</Badge>}
			{value.reviewState === 'corrected' && <Badge variant="done">Corrected</Badge>}
			{value.reviewState === 'carried_over' && (
				<Tooltip>
					<TooltipTrigger asChild>
						<Badge variant="done">
							Carried over from {comparedTo === null ? 'the previous version' : `v${comparedTo}`}
						</Badge>
					</TooltipTrigger>
					<TooltipContent>Reviewed in {previousLabel}; the value and its quote are unchanged.</TooltipContent>
				</Tooltip>
			)}
		</>
	);
}

function ValueBody({ value }: { value: ExtractedValueDto }) {
	const isGap = value.value === null;
	const note = value.review?.note;

	if (value.reviewState === 'corrected') {
		return (
			<div className="flex flex-col gap-1 text-sm">
				<p>
					<span className="text-muted-foreground">Corrected value: </span>
					<span className="text-lg font-semibold">{value.effectiveValue}</span>
				</p>
				<p className="text-muted-foreground">
					Original value: {isGap ? 'no value found' : <span className="line-through">{value.value}</span>}
				</p>
				{note && <p className="text-muted-foreground">Note: {note}</p>}
			</div>
		);
	}

	if (isGap && value.effectiveValue === null) {
		return (
			<div className="text-sm">
				<p className="text-muted-foreground">
					{value.reviewState === 'pending' ? 'No value found' : 'Confirmed missing'}
				</p>
				{value.gapReason && <p>Reason: {value.gapReason}</p>}
				{note && <p className="text-muted-foreground">Note: {note}</p>}
			</div>
		);
	}

	return (
		<div className="text-sm">
			<p className="text-lg font-semibold">{value.effectiveValue}</p>
			{note && <p className="text-muted-foreground">Note: {note}</p>}
		</div>
	);
}
