import { createContext, useContext } from 'react'

export const PublicOverviewContext = createContext(null)

export function usePublicOverview() {
  const value = useContext(PublicOverviewContext)
  if (!value) throw new Error('usePublicOverview requires PublicOverviewProvider')
  return value
}
