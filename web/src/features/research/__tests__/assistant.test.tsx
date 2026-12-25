/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { ResearchAssistant } from '../index'
import { KnowledgeSearch } from '../knowledge-search'

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'test', role: 1 })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
})

test('selects an account token and model without copying credentials', async () => {
  const fetchModels = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data: [{ id: 'available-chat' }] }),
  })
  vi.stubGlobal('fetch', fetchModels)
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (String(url).startsWith('/api/token/?')) {
      return {
        data: {
          success: true,
          data: {
            items: [
              { id: 9, name: 'Research key', status: 1, expired_time: -1 },
              { id: 10, name: 'Disabled key', status: 2, expired_time: -1 },
            ],
            total: 2,
          },
        },
      }
    }
    if (url === '/api/user/models') {
      return { data: { success: true, data: ['available-chat'] } }
    }
    return { data: { success: true, data: [] } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'test-secret' } },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await screen.findByRole('option', { name: 'Research key' })
  expect(
    screen.queryByRole('option', { name: 'Disabled key' })
  ).not.toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Select API token'), '9')
  await waitFor(() =>
    expect(screen.getByLabelText('API token')).toHaveValue('sk-test-secret')
  )
  expect(post).toHaveBeenCalledWith('/api/token/9/key')
  await waitFor(() =>
    expect(fetchModels).toHaveBeenCalledWith('/v1/models', {
      headers: { Authorization: 'Bearer sk-test-secret' },
    })
  )
  await screen.findByRole('option', { name: 'available-chat' })
  await user.selectOptions(
    screen.getByLabelText('Select model'),
    'available-chat'
  )
  expect(screen.getByLabelText('Model')).toHaveValue('available-chat')
})

test('changing tokens replaces an unauthorized model and disables manual credentials while loading', async () => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (String(url).startsWith('/api/token/?')) {
      return {
        data: {
          success: true,
          data: {
            total: 2,
            items: [
              { id: 9, name: 'First key', status: 1, expired_time: -1 },
              { id: 11, name: 'Second key', status: 1, expired_time: -1 },
            ],
          },
        },
      }
    }
    return { data: { success: true, data: [] } }
  })
  let resolveKey: (value: unknown) => void = () => {}
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: true, data: { key: 'first' } } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveKey = resolve
        })
    )
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, options) => ({
      ok: true,
      json: async () => ({
        data:
          options.headers.Authorization === 'Bearer sk-first'
            ? [{ id: 'model-a' }, { id: 'model-b' }]
            : [{ id: 'model-a' }],
      }),
    }))
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await screen.findByRole('option', { name: 'First key' })
  await user.selectOptions(screen.getByLabelText('Select API token'), '9')
  await waitFor(() =>
    expect(screen.getByLabelText('Select model')).toBeEnabled()
  )
  await user.selectOptions(screen.getByLabelText('Select model'), 'model-b')
  await user.selectOptions(screen.getByLabelText('Select API token'), '11')
  await waitFor(() => expect(screen.getByLabelText('API token')).toBeDisabled())
  expect(screen.getByLabelText('Model')).toHaveValue('')
  resolveKey({ data: { success: true, data: { key: 'second' } } })
  await waitFor(() =>
    expect(screen.getByLabelText('Model')).toHaveValue('model-a')
  )
  expect(
    screen.queryByRole('option', { name: 'model-b' })
  ).not.toBeInTheDocument()
})

afterEach(() => {
  useAuthStore.getState().auth.reset()
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('requires the inputs before sending a billed request', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  expect(screen.getByRole('button', { name: 'Ask assistant' })).toBeDisabled()
  expect(
    screen.getAllByText('Enter an API token above.').length
  ).toBeGreaterThan(0)
  expect(
    screen.getByText('Select a document or attach a calculation result.')
  ).toBeVisible()
  expect(screen.getByText('Enter a question.')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Organize knowledge base' })
  ).toHaveAccessibleDescription(/Upload source documents/)
  expect(
    screen.getByRole('button', { name: 'Compare notes' })
  ).toHaveAccessibleDescription(/at least two documents/)
  expect(
    screen.getByRole('button', { name: 'Semantic search' })
  ).toHaveAccessibleDescription(/Enter an embedding model/)
})

test('the workspace toolbar links each tool to its visible page section', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  const links = within(
    screen.getByRole('navigation', { name: 'Research tools' })
  ).getAllByRole('link')
  expect(links).toHaveLength(6)
  for (const link of links) {
    const anchor = link.getAttribute('href')
    if (!anchor) throw new Error('Research tool link has no target')
    expect(document.querySelector(anchor)).toBeInTheDocument()
  }
})

test('a truncated answer waits for an explicit continuation and appends the next response with the original evidence', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: [{ id: 7, name: 'notes.txt', text: 'source evidence' }],
    },
  })
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          { finish_reason: 'length', message: { content: 'First part' } },
        ],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          { finish_reason: 'stop', message: { content: 'Final part' } },
        ],
      }),
    })
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'notes.txt' }))
  await user.type(screen.getByLabelText('API token'), 'test-key')
  await user.type(
    screen.getByLabelText('Question'),
    'Explain the source evidence'
  )
  await user.click(screen.getByRole('button', { name: 'Ask assistant' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('incomplete')
  expect(screen.getByText('First part')).toBeVisible()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Continue answer' }))
  expect(await screen.findByText(/First part\s+Final part/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Continue answer' })
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  const first = JSON.parse(fetchMock.mock.calls[0][1].body)
  const next = JSON.parse(fetchMock.mock.calls[1][1].body)
  expect(next.documents).toEqual(first.documents)
  expect(next.max_tokens).toBe(8192)
  expect(next.question).toContain('Explain the source evidence')
  expect(JSON.parse(next.context)).toMatchObject({
    original_question: 'Explain the source evidence',
    previous_answer: 'First part',
  })
})

test('changing the question disables stale continuation while keeping the incomplete-answer warning', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: [{ id: 7, name: 'notes.txt', text: 'evidence' }],
    },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          { finish_reason: 'length', message: { content: 'Partial answer' } },
        ],
      }),
    })
  )
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'notes.txt' }))
  await user.type(screen.getByLabelText('API token'), 'test-key')
  await user.type(screen.getByLabelText('Question'), 'question')
  await user.click(screen.getByRole('button', { name: 'Ask assistant' }))
  await screen.findByRole('button', { name: 'Continue answer' })
  await user.type(screen.getByLabelText('Question'), ' changed')
  expect(
    screen.queryByRole('button', { name: 'Continue answer' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('incomplete')
  expect(screen.getByText('Partial answer')).toBeVisible()
})

test('imports a document and sends it with an ephemeral token', async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: { success: true, data: [] } })
    .mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 7, name: 'report.txt', text: '营业收入增长' }],
      },
    })
  vi.spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { name: 'report.txt', text: '营业收入增长' },
      },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { id: 7, name: 'report.txt', text: '营业收入增长' },
      },
    })
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ choices: [{ message: { content: '收入增长' } }] }),
  })
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  await waitFor(() => expect(screen.getByLabelText('Document')).toBeEnabled())
  await user.upload(
    screen.getByLabelText('Document'),
    new File(['营业收入增长'], 'report.txt', { type: 'text/plain' })
  )
  await screen.findByText(/report.txt/)
  await user.type(screen.getByLabelText('API token'), 'sk-example')
  await user.type(screen.getByLabelText('Question'), '营业收入如何')
  await user.click(screen.getByRole('button', { name: 'Ask assistant' }))
  await screen.findByText('收入增长')
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
  const [path, options] = fetchMock.mock.calls[0]
  expect(path).toBe('/v1/agent/chat/completions')
  expect(options.headers.Authorization).toBe('Bearer sk-example')
  expect(JSON.parse(options.body).documents[0].text).toBe('营业收入增长')
})

test('selects multiple saved documents and confirms deletion', async () => {
  vi.mocked(api.get).mockImplementation(async (url) =>
    url === '/api/knowledge/documents'
      ? {
          data: {
            success: true,
            data: [
              { id: 1, name: 'one.txt', text: 'one text' },
              { id: 2, name: 'two.txt', text: 'two text' },
            ],
          },
        }
      : { data: { success: true, data: [] } }
  )
  const remove = vi
    .spyOn(api, 'delete')
    .mockResolvedValue({ data: { success: true } })
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'answer' } }] }),
  })
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'one.txt' }))
  await user.click(screen.getByRole('button', { name: 'two.txt' }))
  await user.type(screen.getByLabelText('API token'), 'sk-example')
  await user.type(screen.getByLabelText('Question'), 'question')
  await user.click(screen.getByRole('button', { name: 'Ask assistant' }))
  await screen.findByText('answer')
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).documents).toHaveLength(2)
  await user.click(
    screen.getByRole('button', { name: 'Delete document: one.txt' })
  )
  expect(remove).not.toHaveBeenCalled()
  const dialog = screen.getByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith('/api/knowledge/documents/1')
  )
})

test('attaches a backtest result and asks without a document', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        trades: [],
        equity: [{ date: '2026-01-05', equity_fen: 10000000 }],
      },
    },
  })
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'Analysis' } }] }),
  })
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResearchAssistant />
    </QueryClientProvider>
  )
  await user.type(
    screen.getByLabelText('Daily price data'),
    '2026-01-05,1000,1010'
  )
  await user.click(screen.getByRole('button', { name: 'Run backtest' }))
  await user.click(
    await screen.findByRole('button', { name: 'Attach result to assistant' })
  )
  await user.type(screen.getByLabelText('API token'), 'sk-example')
  await user.click(screen.getByRole('button', { name: 'Ask assistant' }))
  await screen.findByText('Analysis')
  const body = JSON.parse(fetchMock.mock.calls[0][1].body)
  expect(body.documents).toEqual([])
  expect(JSON.parse(body.context)).toMatchObject({
    kind: 'backtest',
    final_equity_fen: 10000000,
  })
})

test('a changed question requires fresh retrieval before answering', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  const search = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          document_id: '1',
          name: 'guide',
          text: 'E01: reset',
          start_rune: 0,
          end_rune: 10,
          score: 1,
        },
      ],
    },
  })
  const chat = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'Reset [S1]' } }] }),
  })
  vi.stubGlobal('fetch', chat)
  const view = (id: number) => {
    const docs = [{ id, name: 'guide', text: 'E01: reset' }]
    return (
      <QueryClientProvider client={client}>
        <KnowledgeSearch
          documents={docs}
          allDocuments={docs}
          model='chat'
          token='test'
          disabled={false}
          onBusyChange={() => {}}
        />
      </QueryClientProvider>
    )
  }
  const { rerender } = render(view(1))
  const query = screen.getByLabelText('Knowledge query')
  await user.type(query, 'E01')
  await user.click(screen.getByRole('button', { name: 'Keyword search' }))
  const ask = await screen.findByRole('button', {
    name: 'Ask agent using these passages',
  })
  await user.click(ask)
  await screen.findByLabelText('Result title')
  await user.clear(query)
  expect(screen.getByLabelText('Result title')).toHaveValue('E01')
  expect(ask).not.toBeInTheDocument()
  await user.type(query, 'How to reset?')
  await user.click(screen.getByRole('button', { name: 'Keyword search' }))
  await user.click(
    await screen.findByRole('button', {
      name: 'Ask agent using these passages',
    })
  )
  await waitFor(() => expect(chat).toHaveBeenCalledTimes(2))
  expect(search).toHaveBeenCalledTimes(2)
  expect(JSON.parse(chat.mock.calls[1][1].body)).toMatchObject({
    question: 'How to reset?',
    documents: [{ text: 'E01: reset' }],
  })
  rerender(view(2))
  expect(screen.queryByText('E01: reset')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Result title')).not.toBeInTheDocument()
})
