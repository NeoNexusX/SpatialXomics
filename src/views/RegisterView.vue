<script setup lang="ts">
import RegisterAccountForm from '@/features/auth/components/RegisterAccountForm.vue'
import RegisterProfileForm from '@/features/auth/components/RegisterProfileForm.vue'
import { useRegisterForm } from '@/features/auth/composables/useRegisterForm'

const state = useRegisterForm()
</script>

<template>
  <div class="flex-1 w-full flex items-center justify-center p-4 sm:p-8 bg-base-200/30 kawaru-text-100">
    <div class="card max-w-5xl w-full bg-base-100 shadow-2xl rounded-2xl border border-base-200">
      <form class="flex flex-col lg:flex-row items-stretch" @submit.prevent="state.register">
        <RegisterAccountForm :state="state" />
        <RegisterProfileForm :state="state" />
      </form>
    </div>
  </div>
</template>
