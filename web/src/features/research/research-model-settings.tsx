import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { fetchTokenKey, getApiKeys } from '@/features/keys/api'
import type { ApiKey } from '@/features/keys/types'
import { getUserModels } from '@/features/playground/api'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

export function ResearchModelSettings(props: {
  ownerId: number
  model: string
  disabled: boolean
  onBusyChange: (busy: boolean) => void
  onTokenChange: (token: string, id?: number) => void
  onModelChange: (model: string) => void
}) {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState('')
  const [revealedKey, setRevealedKey] = useState('')
  const requestVersion = useRef(0)
  useEffect(
    () => () => {
      requestVersion.current += 1
    },
    []
  )
  const tokens = useQuery({
    queryKey: ['research-tokens', props.ownerId],
    gcTime: 0,
    queryFn: async () => {
      const items: ApiKey[] = []
      for (let page = 1; ; page += 1) {
        const result = requireServerSuccess(
          await getApiKeys({ p: page, size: 100 })
        )
        const batch = result.data?.items ?? []
        items.push(...batch)
        if (!batch.length || items.length >= (result.data?.total ?? 0)) break
      }
      return items.filter(
        (token) =>
          token.status === 1 &&
          (token.expired_time === -1 || token.expired_time > Date.now() / 1000)
      )
    },
  })
  const models = useQuery({
    queryKey: ['research-models', props.ownerId, selectedId],
    gcTime: 0,
    enabled: !selectedId || !!revealedKey,
    queryFn: async () => {
      if (!selectedId) {
        return getUserModels(useAuthStore.getState().auth.user?.group ?? '')
      }
      const response = await fetch('/v1/models', {
        headers: { Authorization: `Bearer ${revealedKey}` },
      })
      if (!response.ok) throw new Error('Unable to load models')
      const result: { data?: { id: string }[] } = await response.json()
      return (result.data ?? []).map((model) => ({
        value: model.id,
        label: model.id,
      }))
    },
  })
  const availableModels = (models.data ?? []).filter(
    (model) => typeof model.value === 'string'
  )
  const firstModel = availableModels[0]?.value
  const onModelChange = props.onModelChange
  useEffect(() => {
    if (firstModel) onModelChange(firstModel)
  }, [firstModel, onModelChange, selectedId])
  const reveal = useMutation({
    gcTime: 0,
    meta: { errorToast: false },
    mutationFn: async ({ id, version }: { id: number; version: number }) => {
      const result = requireServerSuccess(await fetchTokenKey(id))
      if (!result.data?.key) throw new Error('Missing token key')
      return { key: result.data.key, version, id }
    },
    onSuccess: ({ key, version, id }) => {
      if (
        version !== requestVersion.current ||
        useAuthStore.getState().auth.user?.id !== props.ownerId
      ) {
        return
      }
      props.onTokenChange(key.startsWith('sk-') ? key : `sk-${key}`, id)
      setRevealedKey(key.startsWith('sk-') ? key : `sk-${key}`)
    },
    onError: (error) => handleServerError(error, t('Unable to load API token')),
  })
  const onBusyChange = props.onBusyChange
  useEffect(() => {
    onBusyChange(reveal.isPending || (!!selectedId && models.isFetching))
    return () => onBusyChange(false)
  }, [onBusyChange, reveal.isPending, selectedId, models.isFetching])
  return (
    <div className='space-y-3'>
      <Label htmlFor='research-token-select'>{t('Select API token')}</Label>
      <NativeSelect
        id='research-token-select'
        className='w-full'
        value={selectedId}
        disabled={props.disabled || tokens.isLoading}
        onChange={(event) => {
          const value = event.target.value
          setSelectedId(value)
          setRevealedKey('')
          props.onTokenChange('')
          props.onModelChange('')
          requestVersion.current += 1
          if (value) {
            reveal.mutate({
              id: Number(value),
              version: requestVersion.current,
            })
          }
        }}
      >
        <NativeSelectOption value=''>
          {t('Select API token')}
        </NativeSelectOption>
        {tokens.data?.map((token) => (
          <NativeSelectOption key={token.id} value={String(token.id)}>
            {token.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {reveal.isPending && <p role='status'>{t('Processing...')}</p>}
      {reveal.isError && <p role='alert'>{t('Unable to load API token')}</p>}
      {tokens.isError && <p role='alert'>{t('Unable to load API tokens')}</p>}
      {tokens.isSuccess && !tokens.data.length && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Create an enabled API token in API Keys first, or enter one manually below.'
          )}
        </p>
      )}
      <Label htmlFor='research-model-select'>{t('Select model')}</Label>
      <NativeSelect
        id='research-model-select'
        className='w-full'
        value={
          availableModels.some((item) => item.value === props.model)
            ? props.model
            : ''
        }
        disabled={props.disabled || models.isLoading}
        onChange={(event) => props.onModelChange(event.target.value)}
      >
        <NativeSelectOption value=''>{t('Select model')}</NativeSelectOption>
        {availableModels.map((model) => (
          <NativeSelectOption key={model.value} value={model.value}>
            {model.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {models.isError && <p role='alert'>{t('Unable to load models')}</p>}
      {models.isSuccess && !availableModels.length && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'No available models. Check channels and token permissions, or enter a model manually below.'
          )}
        </p>
      )}
    </div>
  )
}
