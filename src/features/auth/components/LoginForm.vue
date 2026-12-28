<script setup lang="ts">
import IconInput from '@/shared/components/IconInput.vue'
import { getAppName } from '@/shared/config/appName'
import { useLoginForm } from '../composables/useLoginForm'

const { username, password, isLoading, login } = useLoginForm()
</script>

<template>
  <form
    class="card max-w-md w-full flex flex-col gap-6 bg-base-100 shadow-xl p-5 sm:p-8 rounded-box border border-base-200"
    @submit.prevent="login"
  >
    <div class="text-center">
      <h2 class="kawaru-text-150 font-bold">{{ $t('auth.login.title') }}</h2>
    </div>

    <IconInput
      v-model="username"
      icon-type="user"
      type="text"
      autocomplete="username"
      required
      :placeholder="$t('common.field.username')"
    />

    <IconInput
      v-model="password"
      icon-type="password"
      type="password"
      autocomplete="current-password"
      required
      :placeholder="$t('common.field.password')"
    />

    <div class="form-control w-full mt-2">
      <button type="submit" class="btn btn-primary w-full kawaru-text-87" :disabled="isLoading">
        <span v-if="isLoading" class="loading loading-spinner"></span>
        {{ isLoading ? $t('auth.login.submitting') : $t('auth.login.submit') }}
      </button>
    </div>

    <div class="text-center">
      <!-- 原先的间隔来自链接内文字开头的空白，改成插值后会被 Vue 的空白压缩吞掉，这里显式补回 -->
      <span class="kawaru-text-100">{{ $t('auth.login.newTo', { app: getAppName() }) }}</span>{{ ' ' }}<router-link
        :to="{ path: '/register', query: $route.query }"
        class="link link-hover text-secondary kawaru-text-100 font-semibold"
      >
        {{ $t('auth.login.createAccount') }}
      </router-link>
      <br />
      <router-link
        :to="{ path: '/forgotpassword', query: $route.query }"
        class="link link-hover kawaru-text-100 text-base-content/70"
      >
        {{ $t('auth.login.forgotPassword') }}
      </router-link>
    </div>
  </form>
</template>
