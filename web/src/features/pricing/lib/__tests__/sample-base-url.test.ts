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
import { describe, expect, it } from 'vitest'

import { sampleBaseUrl } from '../sample-base-url'

describe('sampleBaseUrl', () => {
  it.each([
    ['https://host/', 'openai', '/v1/chat/completions', 'https://host'],
    [' https://host/api/v1/ ', 'openai', '/v1/responses', 'https://host/api'],
    ['https://host/api/v1/v1', 'embeddings', '/v1/embeddings', 'https://host/api'],
    ['https://host/v1', 'anthropic', '/v1/messages', 'https://host/v1'],
    ['https://host/v1', 'gemini', '/v1/models', 'https://host/v1'],
    ['https://host/v1', 'openai', '/v10/custom', 'https://host/v1'],
    ['https://host/v1/custom/', 'openai', '/v1/images', 'https://host/v1/custom'],
  ])('normalizes %s for %s %s', (base, type, path, expected) => {
    expect(sampleBaseUrl(base, type, path)).toBe(expected)
  })
})
