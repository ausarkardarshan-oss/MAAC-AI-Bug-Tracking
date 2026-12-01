import axios from 'axios'
import toast from 'react-hot-toast'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
})

// Request interceptor — attach token and org header
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken')
  if (token) config.headers.Authorization = `Bearer ${token}`

  const orgId = localStorage.getItem('currentOrgId')
  if (orgId) config.headers['X-Organization-ID'] = orgId

  return config
})

// Response interceptor — handle token refresh and errors
let isRefreshing = false
let failedQueue = []

const processQueue = (error, token = null) => {
  failedQueue.forEach((prom) => {
    if (error) prom.reject(error)
    else prom.resolve(token)
  })
  failedQueue = []
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config

    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`
            return api(originalRequest)
          })
          .catch((err) => Promise.reject(err))
      }

      originalRequest._retry = true
      isRefreshing = true

      const refreshToken = localStorage.getItem('refreshToken')

      if (!refreshToken) {
        localStorage.removeItem('accessToken')
        localStorage.removeItem('refreshToken')
        window.location.href = '/login'
        return Promise.reject(error)
      }

      try {
        const response = await axios.post(`${api.defaults.baseURL}/auth/refresh`, { refreshToken })
        const { accessToken, refreshToken: newRefreshToken } = response.data.data
        localStorage.setItem('accessToken', accessToken)
        localStorage.setItem('refreshToken', newRefreshToken)
        processQueue(null, accessToken)
        originalRequest.headers.Authorization = `Bearer ${accessToken}`
        return api(originalRequest)
      } catch (refreshError) {
        processQueue(refreshError, null)
        localStorage.clear()
        window.location.href = '/login'
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    // Handle specific errors
    let message = error.response?.data?.error?.message || error.message || 'An error occurred'
    if (error.message === 'Network Error' || !error.response) {
      message = 'Unable to connect to server. Please verify the backend is running on port 5000.'
    }

    if (error.response?.status === 429) {
      // Fixed id: many polling requests failing at once show a single toast, not a stack of them.
      toast.error('Too many requests. Please slow down.', { id: 'rate-limited' })
    } else if (error.response?.status === 403) {
      toast.error('You do not have permission for this action.')
    } else if (error.response?.status === 500) {
      toast.error('Server error. Please try again later.')
    }

    return Promise.reject({
      ...error,
      message,
      code: error.response?.data?.error?.code,
      details: error.response?.data?.error?.details || [],
    })
  }
)

export default api

