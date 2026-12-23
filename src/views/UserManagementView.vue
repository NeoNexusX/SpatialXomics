<script setup lang="ts">
import { useUserManagement } from '@/features/users/composables/useUserManagement'
import UserStats from '@/features/users/components/UserStats.vue'
import UserTable from '@/features/users/components/UserTable.vue'
import UserDrawer from '@/features/users/components/UserDrawer.vue'
import ConfirmDialog from '@/shared/components/ConfirmDialog.vue'
import LoadErrorAlert from '@/shared/components/LoadErrorAlert.vue'

const {
  users,
  loading,
  error,
  authStore,
  deleteConfirm,
  filters,
  selectedUser,
  size,
  meta,
  stats,
  fetchPage,
  resetFilters,
  handleSearch,
  openDrawer,
  closeDrawer,
  promptDeleteUser,
  goToPage,
  changeSize,
  quotaLimits,
  quotaLoading,
  saveUserQuota,
} = useUserManagement()
</script>

<template>
  <div class="min-h-screen bg-base-200 font-sans kawaru-text-100">
    <!-- Main Content -->
    <div class="container mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-8">
      <!-- 1. Top Banner -->
      <div class="flex flex-col sm:flex-row items-start justify-between gap-4 mb-6">
        <div>
          <h1 class="kawaru-text-page-title leading-[1.15] font-semibold text-base-content">{{ $t('users.management.title') }}</h1>
          <p class="kawaru-text-100 text-base-content/60 mt-1">{{ $t('users.management.subtitle') }}</p>
        </div>
        <button
          class="btn btn-primary rounded-lg shadow-sm border-none kawaru-text-87"
          @click="fetchPage()"
          :disabled="loading"
        >
          <span v-if="loading" class="loading loading-spinner loading-sm"></span>
          <SvgIcon v-else type="refresh" class="h-4 w-4" />
          {{ $t('common.action.refresh') }}
        </button>
      </div>

      <UserStats :stats="stats" />

      <LoadErrorAlert
        v-if="error"
        :target="$t('users.management.target')"
        :message="error"
        @retry="fetchPage()"
      />

      <UserTable
        :users="users"
        :loading="loading"
        v-model:filters="filters"
        :meta="meta"
        :size="size"
        @search="handleSearch"
        @reset-filters="resetFilters"
        @open-drawer="openDrawer"
        @go-to-page="goToPage"
        @change-size="changeSize"
      />
    </div>

    <UserDrawer
      :selected-user="selectedUser"
      :current-username="authStore.user?.username"
      v-model:quota-limits="quotaLimits"
      :quota-loading="quotaLoading"
      @close="closeDrawer"
      @delete="promptDeleteUser"
      @save-quota="saveUserQuota"
    />

    <!-- Delete Confirmation Modal -->
    <ConfirmDialog
      :open="deleteConfirm.isOpen"
      :title="$t('users.management.deleteTitle')"
      :message="$t('users.management.deleteMessage', { name: selectedUser?.username ?? '' })"
      :confirm-label="$t('users.management.deleteConfirm')"
      danger
      @confirm="deleteConfirm.confirm"
      @cancel="deleteConfirm.cancel"
    />
  </div>
</template>
