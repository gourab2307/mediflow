import { useEffect, useState } from 'react'

export function usePublicPreview(listRequest, detailRequest) {
  const [list, setList] = useState({ status: 'loading', data: [], error: '' })
  const [listAttempt, setListAttempt] = useState(0)
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState({ status: 'loading', data: null, error: '' })
  const [detailAttempt, setDetailAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    listRequest({ limit: 6, page: 1 }, controller.signal).then((result) => {
      if (!controller.signal.aborted) setList({ status: 'ready', data: result.data, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setList({ status: 'error', data: [], error: error.message || 'Unable to load directory.' })
    })
    return () => controller.abort()
  }, [listRequest, listAttempt])

  useEffect(() => {
    if (!selectedId) return undefined
    const controller = new AbortController()
    detailRequest(selectedId, controller.signal).then((data) => {
      if (!controller.signal.aborted) setDetail({ status: 'ready', data, error: '' })
    }).catch((error) => {
      if (!controller.signal.aborted) setDetail({ status: 'error', data: null, error: error.message || 'Unable to load details.' })
    })
    return () => controller.abort()
  }, [detailRequest, selectedId, detailAttempt])

  return {
    list, detail, selectedId,
    retryList: () => { setList({ status: 'loading', data: [], error: '' }); setListAttempt((value) => value + 1) },
    openDetail: (id) => { setDetail({ status: 'loading', data: null, error: '' }); setSelectedId(id) },
    closeDetail: () => setSelectedId(null),
    retryDetail: () => { setDetail({ status: 'loading', data: null, error: '' }); setDetailAttempt((value) => value + 1) },
  }
}
