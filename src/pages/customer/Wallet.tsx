// The customer's own points, membership, packages, vouchers and receipts.
import { api } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Loadable, PageHeader } from '../../components/ui'
import { WalletView } from '../../components/WalletView'

export default function CustomerWallet() {
  const w = useLoad(() => api.wallet(), [])
  return (
    <>
      <PageHeader title="My wallet" subtitle="Points, membership, packages and receipts" />
      <Loadable state={w}>{(d) => <WalletView w={d} />}</Loadable>
    </>
  )
}
