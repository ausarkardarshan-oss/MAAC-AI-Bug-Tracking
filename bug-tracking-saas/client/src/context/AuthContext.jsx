import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '../services/api'
import toast from 'react-hot-toast'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [organizations, setOrganizations] = useState([])
  const [currentOrg, setCurrentOrg] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isAuthenticated, setIsAuthenticated] = useState(false)

  const loadCurrentOrg = useCallback((orgs) => {
    if (!orgs?.length) return
    const savedOrgId = localStorage.getItem('currentOrgId')
    const org = savedOrgId ? orgs.find((o) => o._id === savedOrgId) : null
    const selected = org || orgs[0]
    setCurrentOrg(selected)
    localStorage.setItem('currentOrgId', selected._id)
  }, [])

  const initialize = useCallback(async () => {
    const token = localStorage.getItem('accessToken')
    if (!token) {
      setIsLoading(false)
      return
    }

    try {
      const { data } = await api.get('/auth/me')
      setUser(data.data.user)
      setOrganizations(data.data.organizations || [])
      loadCurrentOrg(data.data.organizations || [])
      setIsAuthenticated(true)
    } catch {
      localStorage.removeItem('accessToken')
      localStorage.removeItem('refreshToken')
      setIsAuthenticated(false)
    } finally {
      setIsLoading(false)
    }
  }, [loadCurrentOrg])

  useEffect(() => {
    initialize()
  }, [initialize])

  const login = async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password })
    const { user: loggedUser, organizations: orgs, accessToken, refreshToken } = data.data
    localStorage.setItem('accessToken', accessToken)
    localStorage.setItem('refreshToken', refreshToken)
    setUser(loggedUser)
    setOrganizations(orgs || [])
    loadCurrentOrg(orgs || [])
    setIsAuthenticated(true)
    return { user: loggedUser, organizations: orgs }
  }

  const register = async (formData) => {
    const { data } = await api.post('/auth/register', formData)
    const { user: newUser, organization, accessToken, refreshToken } = data.data
    localStorage.setItem('accessToken', accessToken)
    localStorage.setItem('refreshToken', refreshToken)
    setUser(newUser)
    if (organization) {
      setOrganizations([{ ...organization, memberRole: 'org_owner' }])
      setCurrentOrg(organization)
      localStorage.setItem('currentOrgId', organization._id)
    }
    setIsAuthenticated(true)
    return data.data
  }

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem('refreshToken')
      await api.post('/auth/logout', { refreshToken })
    } catch {}
    localStorage.removeItem('accessToken')
    localStorage.removeItem('refreshToken')
    localStorage.removeItem('currentOrgId')
    setUser(null)
    setOrganizations([])
    setCurrentOrg(null)
    setIsAuthenticated(false)
  }

  const switchOrganization = (org) => {
    setCurrentOrg(org)
    localStorage.setItem('currentOrgId', org._id)
    window.location.reload() // Refresh to reload org-scoped data
  }

  const updateUser = (updates) => {
    setUser((prev) => ({ ...prev, ...updates }))
  }

  const refreshOrganizations = async () => {
    try {
      const { data } = await api.get('/auth/me')
      setOrganizations(data.data.organizations || [])
    } catch {}
  }

  const value = {
    user,
    organizations,
    currentOrg,
    isLoading,
    isAuthenticated,
    login,
    register,
    logout,
    switchOrganization,
    updateUser,
    refreshOrganizations,
    memberRole: currentOrg?.memberRole,
    isOrgAdmin: ['org_owner', 'org_admin'].includes(currentOrg?.memberRole),
    isSuperAdmin: user?.role === 'super_admin',
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}

