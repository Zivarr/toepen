import type { ComponentChildren } from 'preact'
import { Button } from './Button'
import { Dialog } from './Dialog'

export function ConfirmDialog(props: {
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  /** The action is running: it can't be confirmed again. */
  busy?: boolean
  children?: ComponentChildren
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog title={props.title} onClose={props.onCancel}>
      <p>{props.message}</p>
      {props.children}
      <div class="dialog-actions">
        <Button variant="ghost" onClick={props.onCancel}>
          Annuleren
        </Button>
        <Button variant={props.danger ? 'danger' : 'primary'} disabled={props.busy} onClick={props.onConfirm}>
          {props.confirmLabel ?? 'OK'}
        </Button>
      </div>
    </Dialog>
  )
}
