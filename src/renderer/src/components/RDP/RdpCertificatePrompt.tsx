import Fingerprint from '../Fingerprint'
import Modal, { ModalButton } from '../Modal'
import { hostWithPort } from '../../lib/format'
import { useTrustPrompts } from '../../lib/useTrustPrompts'

type CertificatePrompt = Parameters<Parameters<Window['api']['rdpCertificates']['onPrompt']>[0]>[0]

function CertificateDetails({ prompt }: Readonly<{ prompt: CertificatePrompt }>) {
  const issuer = prompt.selfSigned ? 'itself (normal for a Windows PC)' : prompt.issuer
  const day = (iso: string) => new Date(iso).toLocaleDateString()
  return (
    <dl className="text-[11.5px] grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all" style={{ color: 'var(--nox-text)' }}>
      <dt style={{ color: 'var(--nox-text-2)' }}>Name</dt>
      <dd>{prompt.names.join(', ') || 'Not given'}</dd>
      {issuer && (
        <>
          <dt style={{ color: 'var(--nox-text-2)' }}>Issued by</dt>
          <dd>{issuer}</dd>
        </>
      )}
      {prompt.validFrom && prompt.validTo && (
        <>
          <dt style={{ color: 'var(--nox-text-2)' }}>Valid</dt>
          <dd>
            {day(prompt.validFrom)} – {day(prompt.validTo)}
            {prompt.expired && <strong> (expired)</strong>}
          </dd>
        </>
      )}
    </dl>
  )
}

function NameMismatch({ prompt }: Readonly<{ prompt: CertificatePrompt }>) {
  if (!prompt.nameMismatch) return null
  return (
    <p className="text-[11.5px]">
      The name on the certificate isn&apos;t the address you connected to ({prompt.host}). That&apos;s expected when
      you connect by IP address or a short name; otherwise check that this is the right PC.
    </p>
  )
}

// Main asks before an RDP connection goes on with an unknown or changed server
// certificate. Nothing, the password included, has been sent to the server yet.
export default function RdpCertificatePrompt() {
  const { current, answer } = useTrustPrompts(window.api.rdpCertificates, 'Could not send certificate decision')
  if (!current) return null
  const host = hostWithPort(current.host, current.port)
  const reject = () => answer('reject')

  if (current.status === 'changed') {
    return (
      <Modal
        key={current.requestId}
        title={`Certificate changed for ${host}`}
        tone="danger"
        onClose={reject}
        width={480}
        footer={
          <>
            <ModalButton onClick={reject} initialFocus>Cancel connection</ModalButton>
            <ModalButton onClick={() => answer('once')}>Connect once</ModalButton>
            <ModalButton variant="danger" onClick={() => answer('trust')}>Replace and connect</ModalButton>
          </>
        }
      >
        <p>
          This isn&apos;t the certificate you trusted for this PC before. Someone could be intercepting the connection
          to get your password. Windows also makes a new certificate about every six months, and when a PC is
          reinstalled or renamed. Only continue if you can explain the change. Your password hasn&apos;t been sent.
        </p>
        <Fingerprint label="New SHA-256 fingerprint" value={current.fingerprint} />
        {current.knownFingerprint && <Fingerprint label="Previously trusted" value={current.knownFingerprint} />}
        <Fingerprint label="New thumbprint, as Windows shows it (SHA-1)" value={current.thumbprint} />
        <CertificateDetails prompt={current} />
        <NameMismatch prompt={current} />
      </Modal>
    )
  }

  return (
    <Modal
      key={current.requestId}
      title={`Trust ${host}?`}
      onClose={reject}
      width={480}
      footer={
        <>
          <ModalButton onClick={reject}>Cancel</ModalButton>
          <ModalButton onClick={() => answer('once')}>Connect once</ModalButton>
          <ModalButton variant="primary" onClick={() => answer('trust')} initialFocus>Trust and connect</ModalButton>
        </>
      }
    >
      <p>
        noxed hasn&apos;t trusted this PC&apos;s Remote Desktop certificate before. If you can, compare the thumbprint
        with the one on the PC (certlm.msc, under Remote Desktop) first. Your password hasn&apos;t been sent.
      </p>
      <Fingerprint label="SHA-256 fingerprint" value={current.fingerprint} />
      <Fingerprint label="Thumbprint, as Windows shows it (SHA-1)" value={current.thumbprint} />
      <CertificateDetails prompt={current} />
      <NameMismatch prompt={current} />
    </Modal>
  )
}
