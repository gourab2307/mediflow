import { useEffect, useState } from 'react'
import { PublicOverviewContext } from './publicOverviewContext.js'
import { getPublicOverview } from './publicApi.js'

export function PublicOverviewProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' })
  const [requestId, setRequestId] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getPublicOverview(controller.signal).then((data) => {
      if (!controller.signal.aborted) setState({ status: 'ready', data, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setState({ status: 'error', data: null, error: error.message || 'Unable to load hospital information.' })
    })
    return () => controller.abort()
  }, [requestId])
  const retry = () => { setState({ status: 'loading', data: null, error: '' }); setRequestId((current) => current + 1) }
  return <PublicOverviewContext.Provider value={{ ...state, retry }}>{children}</PublicOverviewContext.Provider>
}

