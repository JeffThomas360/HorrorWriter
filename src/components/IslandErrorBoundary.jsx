import React from 'react'
import { reportClientError } from '../lib/errorReporter'

export default class IslandErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    console.error('[IslandErrorBoundary] React island crash:', error, errorInfo)
    reportClientError('island', error, errorInfo?.componentStack)
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
    if (typeof window !== 'undefined') {
      window.location.reload()
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="my-4 p-6 sm:p-8 rounded-md bg-[var(--color-surface)]">
          <h4 className="text-xl mb-2">This part of the page stopped working.</h4>
          {this.state.error?.message && (
            <p className="text-[var(--color-ash)] break-words">{this.state.error.message}</p>
          )}
          <button type="button" onClick={this.handleReset} className="btn mt-5">
            Reload the page
          </button>
        </div>
      )
    }

    return this.props.children
  }
}
