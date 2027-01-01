import { Fragment, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'

/**
 * An address shown whole, wrapping and large enough to type into another device
 * that you can't paste into (an e-reader, say). Never a one-line box that cuts it off.
 */
export function FullAddress({ label, value, copy = true, children }: { label: string; value: string; /** false where there's a Copy button already */ copy?: boolean; children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      prompt('Copy this address', value)
    }
  }
  return (
    <div className="full-address" role="group" aria-label={label}>
      <span>{label}</span>
      <code>
        {/* lines break after a slash where they can */}
        {value.match(/[^/]*\/*/g)?.map((part, i) => (
          <Fragment key={i}>
            {part}
            <wbr />
          </Fragment>
        ))}
      </code>
      {copy && (
        <button type="button" onClick={() => void doCopy()}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
        </button>
      )}
      {children}
    </div>
  )
}
